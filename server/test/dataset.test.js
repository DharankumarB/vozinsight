import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import ExcelJS from 'exceljs';
import XLSX from '@e965/xlsx';
import app from '../src/app.js';
import Dataset from '../src/models/Dataset.js';
import DatasetRow from '../src/models/DatasetRow.js';
import User from '../src/models/User.js';
import { registerLimiter } from '../src/routes/auth.routes.js';
import { uploadLimiter } from '../src/routes/dataset.routes.js';
import { createAuthToken, AUTH_COOKIE_NAME } from '../src/utils/auth.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-123456';

let mongo;
let owner;
let otherUser;
let userCounter = 0;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), Dataset.init(), DatasetRow.init()]);
});

beforeEach(async () => {
  await uploadLimiter.resetKey('127.0.0.1');
  await Promise.all([
    DatasetRow.deleteMany({}),
    Dataset.deleteMany({}),
    User.deleteMany({}),
  ]);
  userCounter += 1;
  [owner, otherUser] = await Promise.all([
    User.create({
      name: 'Dataset Owner',
      email: `owner-${userCounter}@example.test`,
      passwordHash: 'not-used-in-this-test',
    }),
    User.create({
      name: 'Other User',
      email: `other-${userCounter}@example.test`,
      passwordHash: 'not-used-in-this-test',
    }),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

function authCookie(user) {
  return `${AUTH_COOKIE_NAME}=${createAuthToken(user._id)}`;
}

function uploadCsv(user, csv, filename = 'report.csv') {
  return request(app)
    .post('/api/datasets')
    .set('Cookie', authCookie(user))
    .attach('file', Buffer.isBuffer(csv) ? csv : Buffer.from(csv), {
      filename,
      contentType: filename.endsWith('.csv') ? 'text/csv'
        : filename.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : filename.endsWith('.xls') ? 'application/vnd.ms-excel'
          : 'text/plain',
    });
}

async function createDatasetRecord(user, name, createdAt = new Date()) {
    return Dataset.create({
      ownerId: user._id,
      name,
      originalFileName: `${name}.csv`,
      columns: ['value'],
      rowCount: 1,
      status: 'ready',
      createdAt,
    });
}

test('uploads valid CSV, trims headers, stores rows separately, and returns a summary', async () => {
  const response = await uploadCsv(
    owner,
    '\uFEFF Name , Revenue \r\nACME,42\r\n"North, Inc.",73\r\n',
  )
    .field('name', 'Quarterly Sales')
    .expect(201);

  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.dataset.columns, ['Name', 'Revenue']);
  assert.equal(response.body.dataset.name, 'Quarterly Sales');
  assert.equal(response.body.dataset.originalFileName, 'report.csv');
  assert.equal(response.body.dataset.rowCount, 2);
  assert.equal(response.body.dataset.status, 'ready');
  assert.equal(response.body.dataset.healthScore, 100);
  assert.ok(response.body.dataset.profiledAt);
  assert.ok(response.body.dataset.insights.some((insight) => insight.title === 'Numeric range in Revenue'));
  assert.equal(response.body.upload.columnCount, 2);
  const savedProfile = await Dataset.findById(response.body.dataset.id);
  assert.equal(savedProfile.profilingSummary.totalRows, 2);
  assert.equal(savedProfile.columnMetadata[1].type, 'number');
  assert.equal(await Dataset.countDocuments({ ownerId: owner._id }), 1);

  const rows = await DatasetRow.find({ datasetId: response.body.dataset.id }).sort({ rowIndex: 1 }).lean();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rowIndex, 0);
  assert.deepEqual(rows[0].rowData, { Name: 'ACME', Revenue: '42' });
  assert.deepEqual(rows[1].rowData, { Name: 'North, Inc.', Revenue: '73' });
});

test('removes dataset metadata and previously inserted rows when a later upload batch fails', async () => {
  const originalInsertMany = DatasetRow.insertMany;
  let batchCount = 0;
  DatasetRow.insertMany = async function insertManyWithFailure(documents, options) {
    batchCount += 1;
    if (batchCount === 2) throw new Error('Injected row batch failure.');
    return originalInsertMany.call(this, documents, options);
  };

  try {
    const csv = `value\n${Array.from({ length: 1_001 }, (_, index) => index).join('\n')}`;
    await uploadCsv(owner, csv).expect(500);
  } finally {
    DatasetRow.insertMany = originalInsertMany;
  }

  assert.equal(batchCount, 2);
  assert.equal(await Dataset.countDocuments({ ownerId: owner._id }), 0);
  assert.equal(await DatasetRow.countDocuments(), 0);
});

test('serves persisted profiles and quality only to the dataset owner and supports re-profiling', async () => {
  const uploaded = await uploadCsv(owner, 'amount\n10\n20\n').expect(201);
  const datasetId = uploaded.body.dataset.id;

  const profileResponse = await request(app)
    .get(`/api/datasets/${datasetId}/profile`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(profileResponse.body.profile.healthScore, 100);
  assert.equal(profileResponse.body.profile.columns[0].numericStatistics.sum, 30);
  assert.ok(profileResponse.body.profile.insights.some((insight) => insight.title === 'Numeric range in amount'));

  const qualityResponse = await request(app)
    .get(`/api/datasets/${datasetId}/quality`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  const savedScore = await Dataset.findById(datasetId).select('scoreBreakdown');
  assert.deepEqual(qualityResponse.body.quality.scoreBreakdown, savedScore.scoreBreakdown);
  assert.deepEqual(qualityResponse.body.quality.scoreBreakdown.weights, {
    completeness: 40,
    uniqueness: 25,
    validity: 25,
    consistency: 10,
  });
  assert.equal((await Dataset.findById(datasetId).select('qualityProfileVersion')).qualityProfileVersion, 2);

  const rerunResponse = await request(app)
    .post(`/api/datasets/${datasetId}/profile`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(rerunResponse.body.profile.summary.totalRows, 2);
  const persistedDataset = await Dataset.findById(datasetId);
  assert.equal(persistedDataset.healthScore, 100);
  assert.equal(persistedDataset.profilingSummary.totalRows, 2);
  assert.equal(persistedDataset.columnMetadata[0].type, 'number');
  assert.ok(persistedDataset.profiledAt);

  await request(app)
    .get(`/api/datasets/${datasetId}/profile`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
  await request(app)
    .get(`/api/datasets/${datasetId}/quality`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
  await request(app)
    .post(`/api/datasets/${datasetId}/profile`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
});

test('persists quality issue counts, examples, and stable affected-row identifiers', async () => {
  const uploaded = await uploadCsv(
    owner,
    'customerId,amount,recorded,region\nA,10,2024-01-01,North\nB,bad,2024-02-31,north\nB,20,2024-03-01,South\nD,,2024-04-01,South\n',
  ).expect(201);
  const response = await request(app)
    .get(`/api/datasets/${uploaded.body.dataset.id}/profile`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  const profile = response.body.profile;
  assert.equal(profile.healthScore, 82.92);
  assert.deepEqual(profile.scoreBreakdown.unavailableMetrics, []);
  assert.equal(profile.summary.duplicateIdentifierCount, 1);
  assert.equal(profile.summary.totalInvalidDateValues, 1);
  assert.equal(profile.summary.totalFormatInconsistencies, 2);
  const duplicateIdentifier = profile.qualityIssues.find((issue) => issue.type === 'duplicate_identifier');
  assert.equal(duplicateIdentifier.affectedRecordCount, 1);
  assert.equal(duplicateIdentifier.affectedRows[0].rowIndex, 2);
  assert.ok(duplicateIdentifier.affectedRows[0].recordId);
  assert.deepEqual(profile.scoreBreakdown.metrics, {
    completeness: {
      score: 93.75,
      affected: 1,
      total: 16,
      weight: 40,
      available: true,
      method: 'Non-missing cells / total cells',
    },
    uniqueness: {
      score: 75,
      affected: 1,
      total: 4,
      weight: 25,
      available: true,
      method: 'Duplicate occurrences in identifier-like columns (highest column count)',
    },
    validity: {
      score: 86.67,
      affected: 2,
      total: 15,
      weight: 25,
      available: true,
      method: 'Values matching the predominant inferred type and valid inferred dates / non-missing cells',
    },
    consistency: {
      score: 50,
      affected: 2,
      total: 4,
      weight: 10,
      available: true,
      method: 'Categorical values in formatting-variant groups / non-missing categorical values',
    },
  });
});

test('does not trust a .csv filename when content is an Excel ZIP file', async () => {
  const xlsxSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
  const response = await uploadCsv(owner, xlsxSignature).expect(415);
  assert.equal(response.body.success, false);
  assert.match(response.body.message, /contents do not match a CSV/);
});

test('rejects CSV content without a supported file extension', async () => {
  await uploadCsv(owner, 'label\nvalue\n', 'report.data').expect(415);
});

test('accepts and profiles a valid XLSX upload', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Data');
  sheet.addRows([['Region', 'Revenue'], ['North', 12], ['South', 8]]);
  const content = Buffer.from(await workbook.xlsx.writeBuffer());
  const response = await uploadCsv(owner, content, 'report.xlsx').expect(201);
  assert.equal(response.body.dataset.rowCount, 2);
  assert.deepEqual(response.body.dataset.columns, ['Region', 'Revenue']);
  assert.equal(response.body.dataset.healthScore, 100);
});

test('discovers and analyzes the selected worksheet while retaining Excel cell types', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Cover').addRow(['Workbook cover']);
  const sheet = workbook.addWorksheet('Measurements');
  sheet.addRows([
    ['Reading', 'Enabled', 'Recorded at'],
    [12.5, true, new Date('2024-01-02T00:00:00.000Z')],
    [8, false, new Date('2024-01-03T00:00:00.000Z')],
  ]);
  const content = Buffer.from(await workbook.xlsx.writeBuffer());
  const sheetsResponse = await request(app)
    .post('/api/datasets/workbook-sheets')
    .set('Cookie', authCookie(owner))
    .attach('file', content, {
      filename: 'measurements.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    .expect(200);
  assert.deepEqual(sheetsResponse.body.sheets, ['Cover', 'Measurements']);

  const uploaded = await request(app)
    .post('/api/datasets')
    .set('Cookie', authCookie(owner))
    .field('worksheet', 'Measurements')
    .attach('file', content, {
      filename: 'measurements.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    .expect(201);
  const rows = await DatasetRow.find({ datasetId: uploaded.body.dataset.id }).sort({ rowIndex: 1 }).lean();
  assert.equal(rows[0].rowData.Reading, 12.5);
  assert.equal(rows[0].rowData.Enabled, true);
  assert.ok(rows[0].rowData['Recorded at'] instanceof Date);
  assert.equal(uploaded.body.dataset.columnMetadata.find((column) => column.name === 'Recorded at').type, 'date');
});

test('accepts legacy XLS workbooks', async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Notes']]), 'Cover');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Name', 'Value'],
    ['First', 5],
    ['Second', 9],
  ]), 'Legacy data');
  const content = XLSX.write(workbook, { bookType: 'xls', type: 'buffer' });
  const preview = await request(app)
    .post('/api/datasets/workbook-sheets')
    .set('Cookie', authCookie(owner))
    .attach('file', content, { filename: 'legacy.xls', contentType: 'application/vnd.ms-excel' })
    .expect(200);
  assert.deepEqual(preview.body.sheets, ['Cover', 'Legacy data']);
  const response = await uploadCsv(owner, content, 'legacy.xls')
    .field('worksheet', 'Legacy data')
    .expect(201);
  assert.deepEqual(response.body.dataset.columns, ['Name', 'Value']);
  assert.equal(response.body.dataset.rowCount, 2);
});

test('rejects unsupported MIME types even when the file is named .csv', async () => {
  const response = await request(app)
    .post('/api/datasets')
    .set('Cookie', authCookie(owner))
    .attach('file', Buffer.from('name\nvalue\n'), {
      filename: 'report.csv',
      contentType: 'application/pdf',
    })
    .expect(415);
  assert.equal(response.body.success, false);
});

test('rejects empty files, header-only CSV, malformed CSV, and datasets without data rows', async () => {
  const invalidFiles = [
    { content: Buffer.alloc(0), message: /empty/ },
    { content: 'name,amount', message: /at least one data row/ },
    { content: 'name,amount\n"unclosed,1', message: /malformed/ },
    { content: ', \n', message: /recognizable header row|at least one data row/ },
  ];

  for (const invalidFile of invalidFiles) {
    const response = await uploadCsv(owner, invalidFile.content).expect(400);
    assert.equal(response.body.success, false);
    assert.match(response.body.message, invalidFile.message);
  }
  assert.equal(await Dataset.countDocuments(), 0);
  assert.equal(await DatasetRow.countDocuments(), 0);
});

test('generates safe names for blank and duplicate headers without losing ragged row values', async () => {
  const response = await uploadCsv(owner, 'Name,, name ,\t\nAda,1,Grace\nBob,2,Linus,extra\n').expect(201);
  assert.deepEqual(response.body.dataset.columns, ['Name', 'Column 2', 'name (2)', 'Column 4']);
  assert.equal(response.body.dataset.rowCount, 2);
  const rows = await DatasetRow.find({ datasetId: response.body.dataset.id }).sort({ rowIndex: 1 }).lean();
  assert.deepEqual(rows[0].rowData, {
    Name: 'Ada',
    'Column 2': '1',
    'name (2)': 'Grace',
    'Column 4': '',
  });
  assert.deepEqual(rows[1].rowData, {
    Name: 'Bob',
    'Column 2': '2',
    'name (2)': 'Linus',
    'Column 4': 'extra',
  });

  const anonymousHeaders = await uploadCsv(owner, ',,\n1,2,3\n').expect(201);
  assert.deepEqual(anonymousHeaders.body.dataset.columns, ['Column 1', 'Column 2', 'Column 3']);
  const anonymousSingleColumn = await uploadCsv(owner, '\nAlice\nBob\n').expect(201);
  assert.deepEqual(anonymousSingleColumn.body.dataset.columns, ['Column 1']);
  assert.equal(anonymousSingleColumn.body.dataset.rowCount, 2);

  const raggedColumn = await uploadCsv(owner, 'Name\nAda,1\nBob,2\n').expect(201);
  assert.deepEqual(raggedColumn.body.dataset.columns, ['Name', 'Column 2']);
  assert.equal(raggedColumn.body.dataset.rowCount, 2);

  const generatedNameCollision = await uploadCsv(owner, 'Name,,Column 2\nA,B,C\n').expect(201);
  assert.deepEqual(generatedNameCollision.body.dataset.columns, ['Name', 'Column 2 (2)', 'Column 2']);
});

test('detects a title row above a likely tabular header', async () => {
  const response = await uploadCsv(owner, 'Monthly Report\nRegion,Amount\nNorth,12\nSouth,15\n').expect(201);
  assert.deepEqual(response.body.dataset.columns, ['Region', 'Amount']);
  assert.equal(response.body.dataset.rowCount, 2);
});

test('preserves unusual non-empty column names through upload and CSV export', async () => {
  const uploaded = await uploadCsv(owner, '"Order #","Margin, %",A-B\n001,2.5,ok\n').expect(201);
  assert.deepEqual(uploaded.body.dataset.columns, ['Order #', 'Margin, %', 'A-B']);
  const exported = await request(app)
    .get(`/api/datasets/${uploaded.body.dataset.id}/export`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(exported.text, 'Order #,"Margin, %",A-B\r\n001,2.5,ok\r\n');
});

test('enforces configured column, row, and file-size limits', async () => {
  const tooManyColumns = `${Array.from({ length: 201 }, (_, index) => `c${index}`).join(',')}\n${Array(201).fill('x').join(',')}`;
  const columnResponse = await uploadCsv(owner, tooManyColumns).expect(413);
  assert.match(columnResponse.body.message, /at most 200 columns/);

  const tooManyRows = `value\n${Array.from({ length: 100_001 }, (_, index) => index).join('\n')}`;
  const rowResponse = await uploadCsv(owner, tooManyRows).expect(413);
  assert.match(rowResponse.body.message, /at most 100000 data rows/);

  const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0x61);
  const sizeResponse = await uploadCsv(owner, oversized).expect(413);
  assert.match(sizeResponse.body.message, /configured size limit/);
});

test('requires authentication before accepting a dataset upload', async () => {
  const response = await request(app)
    .post('/api/datasets')
    .attach('file', Buffer.from('name\nvalue\n'), 'report.csv')
    .expect(401);
  assert.equal(response.body.success, false);
  assert.equal(await Dataset.countDocuments(), 0);
});

test('inserts rows in batches and owner-scopes list, detail, and delete operations', async () => {
  const batchedCsv = `value\n${Array.from({ length: 1_001 }, (_, index) => index).join('\n')}`;
  const uploaded = await uploadCsv(owner, batchedCsv).expect(201);
  const datasetId = uploaded.body.dataset.id;
  assert.equal(await DatasetRow.countDocuments({ datasetId }), 1_001);
  assert.ok(await DatasetRow.exists({ datasetId, rowIndex: 1_000 }));

  const ownerList = await request(app)
    .get('/api/datasets?limit=5')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(ownerList.body.pagination.total, 1);
  assert.equal(ownerList.body.datasets[0].id, datasetId);

  await request(app)
    .get(`/api/datasets/${datasetId}`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
  await request(app)
    .delete(`/api/datasets/${datasetId}`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
  assert.equal(await DatasetRow.countDocuments({ datasetId }), 1_001);

  const detail = await request(app)
    .get(`/api/datasets/${datasetId}`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(detail.body.dataset.rowCount, 1_001);

  await request(app)
    .delete(`/api/datasets/${datasetId}`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(await Dataset.countDocuments({ _id: datasetId }), 0);
  assert.equal(await DatasetRow.countDocuments({ datasetId }), 0);
});

test('paginates dataset metadata on the backend and returns an empty list for an empty workspace', async () => {
  const emptyList = await request(app)
    .get('/api/datasets')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(emptyList.body.datasets, []);
  assert.deepEqual(emptyList.body.pagination, { page: 1, limit: 10, total: 0, pages: 0 });

  await Promise.all(Array.from({ length: 12 }, (_, index) =>
    createDatasetRecord(owner, `Page ${String(index).padStart(2, '0')}`)));

  const firstPage = await request(app)
    .get('/api/datasets?page=1&limit=10')
    .set('Cookie', authCookie(owner))
    .expect(200);
  const secondPage = await request(app)
    .get('/api/datasets?page=2&limit=10')
    .set('Cookie', authCookie(owner))
    .expect(200);

  assert.equal(firstPage.body.datasets.length, 10);
  assert.equal(secondPage.body.datasets.length, 2);
  assert.equal(firstPage.body.pagination.pages, 2);
  assert.notEqual(firstPage.body.datasets[0].id, secondPage.body.datasets[0].id);
  assert.equal(Object.hasOwn(firstPage.body.datasets[0], 'profilingSummary'), false);
});

test('searches dataset names case-insensitively and treats search input literally', async () => {
  await Promise.all([
    createDatasetRecord(owner, 'Quarterly [North]'),
    createDatasetRecord(owner, 'Quarterly South'),
    createDatasetRecord(otherUser, 'Quarterly [North] private'),
  ]);

  const response = await request(app)
    .get('/api/datasets?search=%5Bnorth%5D')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(response.body.pagination.total, 1);
  assert.equal(response.body.datasets[0].name, 'Quarterly [North]');

  const noMatches = await request(app)
    .get('/api/datasets?search=not-present')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(noMatches.body.datasets.length, 0);
});

test('sorts datasets by upload date and case-insensitive name with stable results', async () => {
  await Promise.all([
    createDatasetRecord(owner, 'Zulu', new Date('2025-01-02T00:00:00.000Z')),
    createDatasetRecord(owner, 'alpha', new Date('2025-01-01T00:00:00.000Z')),
    createDatasetRecord(owner, 'Bravo', new Date('2025-01-03T00:00:00.000Z')),
  ]);

  const newestFirst = await request(app)
    .get('/api/datasets?sortBy=createdAt&order=desc')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(newestFirst.body.datasets.map((dataset) => dataset.name), ['Bravo', 'Zulu', 'alpha']);

  const oldestFirst = await request(app)
    .get('/api/datasets?sortBy=createdAt&order=asc')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(oldestFirst.body.datasets.map((dataset) => dataset.name), ['alpha', 'Zulu', 'Bravo']);

  const nameSorted = await request(app)
    .get('/api/datasets?sortBy=name&order=asc')
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(nameSorted.body.datasets.map((dataset) => dataset.name), ['alpha', 'Bravo', 'Zulu']);
});

test('returns owner-scoped dataset details with profiling metadata', async () => {
  const dataset = await createDatasetRecord(owner, 'Detail dataset');
  dataset.profilingSummary = { totalRows: 1, totalColumns: 1 };
  dataset.healthScore = 90;
  dataset.columnMetadata = [{ name: 'value', type: 'number', missingCount: 0, uniqueCount: 1 }];
  await dataset.save();

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(response.body.dataset.healthScore, 90);
  assert.equal(response.body.dataset.profilingSummary.totalRows, 1);
  assert.equal(response.body.dataset.columnMetadata[0].name, 'value');
  assert.ok(response.body.dataset.suggestedQuestions.includes('What is the total value?'));

  await request(app)
    .get(`/api/datasets/${dataset._id}`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
});

test('returns the first and second rows pages with twenty rows by default', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Preview',
    originalFileName: 'preview.csv',
    columns: ['value'],
    rowCount: 45,
    status: 'ready',
  });
  await DatasetRow.insertMany(Array.from({ length: 45 }, (_, rowIndex) => ({
    datasetId: dataset._id,
    rowIndex,
    rowData: { value: `value-${rowIndex}` },
  })));

  const firstPage = await request(app)
    .get(`/api/datasets/${dataset._id}/rows`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  const secondPage = await request(app)
    .get(`/api/datasets/${dataset._id}/rows?page=2`)
    .set('Cookie', authCookie(owner))
    .expect(200);

  assert.equal(firstPage.body.rows.length, 20);
  assert.equal(firstPage.body.pagination.limit, 20);
  assert.ok(firstPage.body.rows[0].id);
  assert.equal(firstPage.body.rows[0].datasetId, dataset._id.toString());
  assert.equal(firstPage.body.rows[0].rowIndex, 0);
  assert.equal(firstPage.body.rows[19].rowIndex, 19);
  assert.equal(secondPage.body.rows.length, 20);
  assert.equal(secondPage.body.rows[0].rowIndex, 20);
  assert.equal(secondPage.body.rows[19].rowIndex, 39);
  await request(app)
    .get(`/api/datasets/${dataset._id}/rows?page=2`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
});

test('retrieves a selected row by stable id within its owner and dataset scope', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Selected records',
    originalFileName: 'selected-records.csv',
    columns: ['name', 'note'],
    rowCount: 2,
    status: 'ready',
  });
  const [first, second] = await DatasetRow.insertMany([
    { datasetId: dataset._id, rowIndex: 0, rowData: { name: 'Darrin Van Huff', note: 'First record' } },
    { datasetId: dataset._id, rowIndex: 1, rowData: { name: 'Darrin Van Huff', note: 'Second record' } },
  ]);
  const search = await request(app)
    .get(`/api/datasets/${dataset._id}/rows?search=Darrin`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(search.body.rows.map((row) => row.id), [first._id.toString(), second._id.toString()]);
  const searchNonNameColumn = await request(app)
    .get(`/api/datasets/${dataset._id}/rows?search=Second%20record`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(searchNonNameColumn.body.rows.map((row) => row.id), [second._id.toString()]);

  const selected = await request(app)
    .get(`/api/datasets/${dataset._id}/rows/${second._id}`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(selected.body.row.id, second._id.toString());
  assert.equal(selected.body.row.datasetId, dataset._id.toString());
  assert.equal(selected.body.row.rowData.note, 'Second record');

  await request(app)
    .get(`/api/datasets/${dataset._id}/rows/${second._id}`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
  await request(app)
    .get(`/api/datasets/${new mongoose.Types.ObjectId()}/rows/${second._id}`)
    .set('Cookie', authCookie(owner))
    .expect(404);
});

test('validates pagination, sorting, and search query parameters', async () => {
  for (const query of [
    'page=0',
    'page=1.5',
    'limit=0',
    'limit=101',
    'sortBy=ownerId',
    'order=random',
  ]) {
    await request(app)
      .get(`/api/datasets?${query}`)
      .set('Cookie', authCookie(owner))
      .expect(400);
  }
  await request(app)
    .get(`/api/datasets/${new mongoose.Types.ObjectId()}/rows?page=0`)
    .set('Cookie', authCookie(owner))
    .expect(400);
});

test('calculates VisualIQ KPIs, category counts, and monthly trend from stored rows', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Quarterly transactions',
    originalFileName: 'transactions.csv',
    columns: ['amount', 'region', 'date'],
    rowCount: 3,
    healthScore: 100,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'amount', type: 'number', isIdentifier: false, numericStatistics: { count: 3 }, uniqueCount: 3 },
      { name: 'region', type: 'string', isIdentifier: false, uniqueCount: 2 },
      { name: 'date', type: 'date', isIdentifier: false, uniqueCount: 3 },
    ],
  });
  await DatasetRow.insertMany([
    { datasetId: dataset._id, rowIndex: 0, rowData: { amount: '10', region: 'North', date: '2024-01-03' } },
    { datasetId: dataset._id, rowIndex: 1, rowData: { amount: '20', region: 'South', date: '2024-01-15' } },
    { datasetId: dataset._id, rowIndex: 2, rowData: { amount: '30', region: 'North', date: '2024-02-02' } },
  ]);

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard`)
    .set('Cookie', authCookie(owner))
    .expect(200);

  assert.deepEqual(response.body.data.dataset.columns, dataset.columns);
  assert.deepEqual(response.body.data.kpis, {
    total: 60,
    metricName: 'amount',
    recordCount: 3,
    totalDatasetRows: 3,
    average: 20,
    metricValueCount: 3,
    topCategory: { value: 'North', count: 2 },
  });
  assert.deepEqual(response.body.data.categoryBreakdown, [
    { value: 'North', count: 2 },
    { value: 'South', count: 1 },
  ]);
  assert.deepEqual(response.body.data.timeTrend, [
    { period: '2024-01', sum: 30 },
    { period: '2024-02', sum: 30 },
  ]);

  const filtered = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?filterValue=North`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(filtered.body.data.kpis.total, 40);
  assert.equal(filtered.body.data.kpis.recordCount, 2);
  assert.equal(filtered.body.data.kpis.average, 20);
  assert.deepEqual(filtered.body.data.timeTrend, [
    { period: '2024-01', sum: 10 },
    { period: '2024-02', sum: 30 },
  ]);

  const dateFiltered = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?dateColumn=date&startDate=2024-01-10&endDate=2024-01-31`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(dateFiltered.body.data.kpis.total, 20);
  assert.equal(dateFiltered.body.data.kpis.recordCount, 1);
  assert.equal(dateFiltered.body.data.selectedColumns.dateRangeApplied, true);
  assert.equal(dateFiltered.body.data.selectedColumns.dateRangeExcludedCount, 2);

  await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?dateColumn=date&startDate=2024-02-01&endDate=2024-01-01`)
    .set('Cookie', authCookie(owner))
    .expect(400);
});

test('builds category-metric comparisons, numeric distributions, and sampled scatter data when supported', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Two-metric dataset',
    originalFileName: 'metrics.csv',
    columns: ['amount', 'cost', 'region'],
    rowCount: 3,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'amount', type: 'number', isIdentifier: false, numericStatistics: { count: 3, distribution: [{ from: 1, to: 5, count: 3 }] } },
      { name: 'cost', type: 'number', isIdentifier: false, numericStatistics: { count: 3, distribution: [{ from: 2, to: 8, count: 3 }] } },
      { name: 'region', type: 'string', semanticType: 'categorical', isIdentifier: false, uniqueCount: 2 },
    ],
  });
  await DatasetRow.insertMany([
    { datasetId: dataset._id, rowIndex: 0, rowData: { amount: '2', cost: '4', region: 'North' } },
    { datasetId: dataset._id, rowIndex: 1, rowData: { amount: '3', cost: '6', region: 'North' } },
    { datasetId: dataset._id, rowIndex: 2, rowData: { amount: '5', cost: '8', region: 'South' } },
  ]);

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?metric=amount`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(response.body.data.categoryMetricBreakdown, [
    { value: 'North', sum: 5, count: 2 },
    { value: 'South', sum: 5, count: 1 },
  ]);
  assert.deepEqual(response.body.data.metricDistribution, [{ from: 1, to: 5, count: 3 }]);
  assert.deepEqual(response.body.data.scatterComparison, {
    xName: 'amount',
    yName: 'cost',
    points: [{ x: 2, y: 4 }, { x: 3, y: 6 }, { x: 5, y: 8 }],
    pointsSampled: false,
  });
});

test('keeps an overflowing time-trend bucket unavailable instead of resuming its sum', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Overflowing trend',
    originalFileName: 'overflow.csv',
    columns: ['amount', 'date'],
    rowCount: 3,
    healthScore: 100,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'amount', type: 'number', isIdentifier: false, numericStatistics: { count: 3 }, uniqueCount: 3 },
      { name: 'date', type: 'date', isIdentifier: false, uniqueCount: 1 },
    ],
  });
  await DatasetRow.insertMany([
    { datasetId: dataset._id, rowIndex: 0, rowData: { amount: '1e308', date: '2024-01-03' } },
    { datasetId: dataset._id, rowIndex: 1, rowData: { amount: '1e308', date: '2024-01-03' } },
    { datasetId: dataset._id, rowIndex: 2, rowData: { amount: '5', date: '2024-01-03' } },
  ]);

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard`)
    .set('Cookie', authCookie(owner))
    .expect(200);

  assert.equal(response.body.data.kpis.total, null);
  assert.deepEqual(response.body.data.timeTrend, [
    { period: '2024-01', sum: null },
  ]);
});

test('rejects invalid VisualIQ column selections and hides another user dataset', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Private data',
    originalFileName: 'private.csv',
    columns: ['amount'],
    rowCount: 1,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'amount', type: 'number', isIdentifier: false, numericStatistics: { count: 1 }, uniqueCount: 1 },
    ],
  });
  await DatasetRow.create({ datasetId: dataset._id, rowIndex: 0, rowData: { amount: '5' } });

  await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?metric=unknown`)
    .set('Cookie', authCookie(owner))
    .expect(400);

  await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard`)
    .set('Cookie', authCookie(otherUser))
    .expect(404);
});

test('groups category values into Other and excludes missing or invalid dates from daily and yearly trends', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Date and category edge cases',
    originalFileName: 'edge-cases.csv',
    columns: ['amount', 'group', 'date'],
    rowCount: 12,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'amount', type: 'number', isIdentifier: false, numericStatistics: { count: 12 }, uniqueCount: 12 },
      { name: 'group', type: 'string', isIdentifier: false, uniqueCount: 12 },
      { name: 'date', type: 'date', isIdentifier: false, uniqueCount: 2 },
    ],
  });
  const categories = 'ABCDEFGHIJKL'.split('');
  await DatasetRow.insertMany(categories.map((group, rowIndex) => ({
    datasetId: dataset._id,
    rowIndex,
    rowData: {
      amount: '1',
      group,
      date: rowIndex === 0 ? '2024-01-03' : rowIndex === 11 ? '2025-02-01' : rowIndex === 5 ? 'not-a-date' : '',
    },
  })));

  const grouped = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(grouped.body.data.categoryBreakdown, [
    ...categories.slice(0, 9).map((value) => ({ value, count: 1 })),
    { value: 'Other', count: 3 },
  ]);
  assert.deepEqual(grouped.body.data.timeTrend, [
    { period: '2024-01', sum: 1 },
    { period: '2025-02', sum: 1 },
  ]);

  const daily = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?period=day`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(daily.body.data.timeTrend, [
    { period: '2024-01-03', sum: 1 },
    { period: '2025-02-01', sum: 1 },
  ]);
  const yearly = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard?period=year`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.deepEqual(yearly.body.data.timeTrend, [
    { period: '2024', sum: 1 },
    { period: '2025', sum: 1 },
  ]);
});

test('returns safe empty dashboard states when the dataset has no rows or eligible dimensions', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Empty dashboard',
    originalFileName: 'empty.csv',
    columns: ['notes'],
    rowCount: 0,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'notes', type: 'empty', isIdentifier: false, uniqueCount: 0 },
    ],
  });

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/dashboard`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(response.body.data.kpis.total, null);
  assert.equal(response.body.data.kpis.average, null);
  assert.equal(response.body.data.kpis.recordCount, 0);
  assert.deepEqual(response.body.data.categoryBreakdown, []);
  assert.deepEqual(response.body.data.timeTrend, []);
  assert.equal(response.body.data.emptyStates.metric, 'No eligible numeric metric column is available.');
  assert.equal(response.body.data.emptyStates.category, 'No eligible string or boolean category column is available.');
});

test('answers supported InsightAI questions only for authenticated dataset owners', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Insight sample',
    originalFileName: 'insight.csv',
    columns: ['Region', 'Revenue', 'Order Date'],
    rowCount: 3,
    profiledAt: new Date(),
    columnMetadata: [
      { name: 'Region', type: 'string', isIdentifier: false, uniqueCount: 2 },
      { name: 'Revenue', type: 'number', isIdentifier: false, uniqueCount: 3 },
      { name: 'Order Date', type: 'date', isIdentifier: false, uniqueCount: 3 },
    ],
  });
  await DatasetRow.insertMany([
    { datasetId: dataset._id, rowIndex: 0, rowData: { Region: 'North', Revenue: '100', 'Order Date': '2024-01-03' } },
    { datasetId: dataset._id, rowIndex: 1, rowData: { Region: 'South', Revenue: '50', 'Order Date': '2024-01-10' } },
    { datasetId: dataset._id, rowIndex: 2, rowData: { Region: 'North', Revenue: '25', 'Order Date': '2024-02-01' } },
  ]);
  const url = `/api/datasets/${dataset._id}/ask`;

  await request(app)
    .post(url)
    .send({ question: 'What is the total revenue?' })
    .expect(401);
  await request(app)
    .post(url)
    .set('Cookie', authCookie(otherUser))
    .send({ question: 'What is the total revenue?' })
    .expect(404);

  const answer = await request(app)
    .post(url)
    .set('Cookie', authCookie(owner))
    .send({ question: 'What is the total revenue?' })
    .expect(200);
  assert.equal(answer.body.success, true);
  assert.equal(answer.body.data.result, 175);
  assert.equal(answer.body.data.rowCount, 3);
  assert.equal(answer.body.data.calculation.validMetricValues, 3);
  assert.deepEqual(answer.body.data.columnsUsed, ['Revenue']);

  const unsupported = await request(app)
    .post(url)
    .set('Cookie', authCookie(owner))
    .send({ question: 'Show revenue by region.' })
    .expect(400);
  assert.equal(unsupported.body.success, false);
  assert.equal(unsupported.body.details.supportedPatterns.length, 6);

  await request(app)
    .post(url)
    .set('Cookie', authCookie(owner))
    .send({ question: 'What is the total revenue?', arbitraryQuery: { $where: 'true' } })
    .expect(400);
});

test('exports authenticated original CSV with ordered headers and rows, escaping, and formula protection', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Sales export',
    originalFileName: '../sales_sample.csv',
    columns: ['Region', 'Notes', 'Formula', 'Amount'],
    rowCount: 2,
  });
  await DatasetRow.insertMany([
    {
      datasetId: dataset._id,
      rowIndex: 1,
      rowData: { Region: 'South', Notes: 'plain text', Formula: ' \t=1+1', Amount: '+5' },
    },
    {
      datasetId: dataset._id,
      rowIndex: 0,
      rowData: {
        Region: 'North',
        Notes: 'quoted, "cell"\nsecond line',
        Formula: '=HYPERLINK("https://example.test","open")',
        Amount: '-10',
      },
    },
  ]);
  const url = `/api/datasets/${dataset._id}/export?format=csv`;

  await request(app).get(url).expect(401);
  await request(app).get(url).set('Cookie', authCookie(otherUser)).expect(404);

  const response = await request(app)
    .get(url)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.match(response.headers['content-type'], /^text\/csv;\s*charset=utf-8$/i);
  assert.match(response.headers['content-disposition'], /filename="sales_sample\.csv"/);
  assert.equal(response.text,
    'Region,Notes,Formula,Amount\r\n'
    + 'North,"quoted, ""cell""\nsecond line","\'=HYPERLINK(""https://example.test"",""open"")",-10\r\n'
    + "South,plain text,' \t=1+1,+5\r\n");
});

test('exports rows within a selected date range and rejects non-date filter columns', async () => {
  const uploaded = await uploadCsv(owner, [
    'recorded,amount',
    '2024-01-01,10',
    '2024-01-15,20',
    '2024-02-01,30',
  ].join('\n')).expect(201);
  const response = await request(app)
    .get(`/api/datasets/${uploaded.body.dataset.id}/export?dateColumn=recorded&startDate=2024-01-10&endDate=2024-01-31`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(response.text, 'recorded,amount\r\n15/01/2024,20\r\n');

  await request(app)
    .get(`/api/datasets/${uploaded.body.dataset.id}/export?dateColumn=amount&startDate=2024-01-10`)
    .set('Cookie', authCookie(owner))
    .expect(400);
  await request(app)
    .get(`/api/datasets/${uploaded.body.dataset.id}/export?startDate=2024-01-10`)
    .set('Cookie', authCookie(owner))
    .expect(400);
});

test('validates export format and hides missing or malformed dataset ids', async () => {
  const validId = new mongoose.Types.ObjectId().toString();
  await request(app)
    .get(`/api/datasets/${validId}/export?format=xlsx`)
    .set('Cookie', authCookie(owner))
    .expect(400);
  await request(app)
    .get(`/api/datasets/${validId}/export?format=csv`)
    .set('Cookie', authCookie(owner))
    .expect(404);
  await request(app)
    .get('/api/datasets/not-an-id/export?format=csv')
    .set('Cookie', authCookie(owner))
    .expect(404);
});

test('exports a formatted Excel analysis report with real profile results and processed rows', async () => {
  const upload = await uploadCsv(owner, 'region,amount,date\nNorth,10,2024-01-10\nSouth,,2024-02-10', 'revenue.csv').expect(201);
  const datasetId = upload.body.dataset.id;
  await Dataset.updateOne(
    { _id: datasetId },
    { $set: { qualityProfileVersion: 1, qualityIssues: [] } },
  );
  await request(app).get(`/api/datasets/${datasetId}/report.xlsx`).expect(401);
  await request(app).get(`/api/datasets/${datasetId}/report.xlsx`).set('Cookie', authCookie(otherUser)).expect(404);
  const response = await request(app)
    .get(`/api/datasets/${datasetId}/report.xlsx?dateColumn=date&startDate=2024-01-01&endDate=2024-01-31`)
    .set('Cookie', authCookie(owner))
    .buffer(true)
    .parse((res, callback) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect(200);
  assert.match(response.headers['content-type'], /spreadsheetml\.sheet/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.body);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), [
    'Executive Summary', 'Dataset Overview', 'KPI Analysis', 'Data Quality',
    'Quality Issues',
    'Statistical Analysis', 'Numeric Analysis', 'Category Analysis', 'Categorical Analysis',
    'Trends and Insights', 'Insights', 'Recommendations', 'Processed Data',
  ]);
  assert.equal(workbook.getWorksheet('KPI Analysis').getRow(2).getCell(2).value, 10);
  assert.equal(workbook.getWorksheet('Processed Data').getRow(2).getCell(1).value, 'North');
  assert.ok(!workbook.getWorksheet('Processed Data').getRow(3).getCell(1).value);
  assert.match(workbook.getWorksheet('Executive Summary').getRow(4).getCell(2).value, /2024-01-01 to 2024-01-31/);
  assert.equal(workbook.getWorksheet('Executive Summary').getImages().length, 2);
  assert.equal(workbook.getWorksheet('Executive Summary').getCell('A2').value, 'A VozLook Studios Product');
  assert.equal(workbook.getWorksheet('Recommendations').getRow(2).getCell(1).value, 'Review missing values in amount');
  assert.match(workbook.getWorksheet('Recommendations').getRow(2).getCell(2).value, /1 of 2 rows/);
  assert.ok(workbook.getWorksheet('Data Quality').getSheetValues()
    .some((row) => row?.[1] === 'completeness'));
  assert.ok(workbook.getWorksheet('Quality Issues').getSheetValues()
    .some((row) => row?.[1] === 'missing_values'));
  assert.ok(workbook.getWorksheet('Trends and Insights').getSheetValues()
    .some((row) => String(row?.[2] || '').includes('What is the total amount')));
});

test('exports a header-only CSV for an empty dataset', async () => {
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Empty export',
    originalFileName: 'empty.csv',
    columns: ['first', 'second'],
    rowCount: 0,
  });

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/export`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  assert.equal(response.text, 'first,second\r\n');
});

test('completes the authenticated dataset workflow from registration through logout', async () => {
  await registerLimiter.resetKey('127.0.0.1');
  const agent = request.agent(app);
  const credentials = {
    name: 'Workflow User',
    email: `workflow-${Date.now()}@example.test`,
    password: 'StrongPass9',
  };
  let userId;
  let datasetId;

  try {
    const registration = await agent
      .post('/api/auth/register')
      .set('Origin', 'http://localhost:5173')
      .send(credentials)
      .expect(201);
    userId = registration.body.user.id;
    assert.equal(Object.hasOwn(registration.body.user, 'passwordHash'), false);

    await agent
      .post('/api/auth/register')
      .set('Origin', 'http://localhost:5173')
      .send(credentials)
      .expect(409);
    await agent.get('/api/datasets').expect(200);
    await agent
      .post('/api/auth/logout')
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    await agent.get('/api/datasets').expect(401);
    await agent
      .post('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .send({ ...credentials, password: 'IncorrectPass9' })
      .expect(401);
    await agent
      .post('/api/auth/login')
      .set('Origin', 'http://localhost:5173')
      .send(credentials)
      .expect(200);
    const currentUser = await agent.get('/api/auth/me').expect(200);
    assert.equal(Object.hasOwn(currentUser.body.user, 'passwordHash'), false);

    const csvRows = ['Region,Revenue,Date,Note'];
    for (let index = 0; index < 25; index += 1) {
      const note = index === 0 ? '=1+1' : 'ordinary';
      csvRows.push(`${index % 2 === 0 ? 'North' : 'South'},${(index + 1) * 100},2024-01-${String(index + 1).padStart(2, '0')},${note}`);
    }
    const uploaded = await agent
      .post('/api/datasets')
      .set('Origin', 'http://localhost:5173')
      .attach('file', Buffer.from(csvRows.join('\r\n')), {
        filename: 'workflow.csv',
        contentType: 'text/csv',
      })
      .expect(201);
    datasetId = uploaded.body.dataset.id;
    assert.equal(uploaded.body.dataset.rowCount, 25);

    const profile = await agent.get(`/api/datasets/${datasetId}/profile`).expect(200);
    assert.equal(profile.body.profile.summary.totalRows, 25);
    assert.ok(Number.isFinite(profile.body.profile.healthScore));
    const firstPage = await agent.get(`/api/datasets/${datasetId}/rows?page=1&limit=20`).expect(200);
    const lastPage = await agent.get(`/api/datasets/${datasetId}/rows?page=2&limit=20`).expect(200);
    assert.equal(firstPage.body.rows.length, 20);
    assert.equal(lastPage.body.rows.length, 5);
    assert.equal(lastPage.body.rows[4].rowIndex, 24);

    const dashboard = await agent.get(`/api/datasets/${datasetId}/dashboard`).expect(200);
    assert.equal(dashboard.body.data.kpis.total, 32_500);
    assert.equal(dashboard.body.data.kpis.average, 1_300);
    const total = await agent
      .post(`/api/datasets/${datasetId}/ask`)
      .set('Origin', 'http://localhost:5173')
      .send({ question: 'What is the total Revenue?' })
      .expect(200);
    assert.equal(total.body.data.result, 32_500);
    assert.ok(total.body.data.calculation.description);
    const highest = await agent
      .post(`/api/datasets/${datasetId}/ask`)
      .set('Origin', 'http://localhost:5173')
      .send({ question: 'Which Region has the highest Revenue?' })
      .expect(200);
    assert.deepEqual(highest.body.data.result, [{ category: 'North', total: 16_900 }]);

    const exported = await agent.get(`/api/datasets/${datasetId}/export?format=csv`).expect(200);
    assert.equal(exported.headers['content-type'], 'text/csv; charset=utf-8');
    assert.match(exported.text, /^Region,Revenue,Date,Note\r\nNorth,100,01\/01\/2024,'=1\+1\r\n/);

    await agent
      .delete(`/api/datasets/${datasetId}`)
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    assert.equal(await DatasetRow.countDocuments({ datasetId }), 0);
    await agent.get(`/api/datasets/${datasetId}`).expect(404);
    await agent
      .post('/api/auth/logout')
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    await agent.get('/api/datasets').expect(401);
  } finally {
    if (datasetId) {
      await DatasetRow.deleteMany({ datasetId });
      await Dataset.deleteOne({ _id: datasetId });
    }
    if (userId) await User.deleteOne({ _id: userId });
  }
});

test('streams a large dataset export in row order', async () => {
  const totalRows = 2500;
  const dataset = await Dataset.create({
    ownerId: owner._id,
    name: 'Large export',
    originalFileName: 'large.csv',
    columns: ['index', 'value'],
    rowCount: totalRows,
  });
  const rows = Array.from({ length: totalRows }, (_, offset) => {
    const rowIndex = totalRows - offset - 1;
    return {
      datasetId: dataset._id,
      rowIndex,
      rowData: { index: String(rowIndex), value: `value-${rowIndex}` },
    };
  });
  await DatasetRow.insertMany(rows);

  const response = await request(app)
    .get(`/api/datasets/${dataset._id}/export?format=csv`)
    .set('Cookie', authCookie(owner))
    .expect(200);
  const lines = response.text.trimEnd().split('\r\n');
  assert.equal(lines.length, totalRows + 1);
  assert.equal(lines[1], '0,value-0');
  assert.equal(lines[lines.length - 1], `${totalRows - 1},value-${totalRows - 1}`);
});
