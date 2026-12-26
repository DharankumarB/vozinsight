import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { test } from 'node:test';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { createExportJob, getExportJob, getOwnedExportJob } from '../src/services/exportJob.store.js';
import { runExportJob, startDatasetExport } from '../src/services/export.service.js';
import { installFakeModels } from './helpers/fakeModels.js';

const ownerId = new mongoose.Types.ObjectId();
const otherOwnerId = new mongoose.Types.ObjectId();
const datasetId = new mongoose.Types.ObjectId();

const dataset = {
  _id: datasetId,
  ownerId,
  name: 'Export test',
  originalFileName: 'export.csv',
  columns: ['name', 'amount', 'recorded', 'active'],
  rowCount: 6,
  status: 'ready',
  profiledAt: new Date(),
  healthScore: 100,
  columnMetadata: [
    { name: 'name', type: 'string', uniqueCount: 5 },
    { name: 'amount', type: 'number', uniqueCount: 5 },
    { name: 'recorded', type: 'date', uniqueCount: 5 },
    { name: 'active', type: 'boolean', uniqueCount: 2 },
  ],
};

const rows = [
  { name: 'North', amount: '100', recorded: '2024-01-05', active: 'true' },
  { name: 'South', amount: '250.5', recorded: '2024-02-15', active: 'false' },
  { name: 'north east', amount: '', recorded: '2024-03-01', active: 'TRUE' },
  { name: 'East', amount: 'not numeric', recorded: 'not-a-date', active: '' },
  { name: null, amount: '0', recorded: '', active: 'false' },
  { name: 'West', amount: '300', recorded: '2024-04-10', active: 'true' },
].map((rowData, index) => ({
  _id: new mongoose.Types.ObjectId(),
  datasetId,
  rowIndex: index,
  rowData,
}));

const amountFilter = {
  logic: 'and',
  conditions: [{ column: 'amount', operator: 'greaterThan', value: '100' }],
};

async function finishJob(job) {
  const completed = await runExportJob(job.id);
  const buffer = completed.filePath ? await readFile(completed.filePath) : null;
  if (completed.filePath) await rm(completed.filePath, { force: true });
  return { job: completed, buffer };
}

test('exports filtered CSV records through a background job with progress', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'csv', scope: 'filtered', filters: amountFilter, sort: [], columns: [] },
    });
    const { job: completed, buffer } = await finishJob(job);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.totalRows, 2);
    assert.equal(completed.processedRows, 2);
    assert.equal(completed.progress, 100);
    assert.match(completed.contentType, /text\/csv/);
    assert.equal(buffer.toString('utf8'),
      'name,amount,recorded,active\r\n'
      + 'South,250.5,15/02/2024,false\r\n'
      + 'West,300,10/04/2024,true\r\n');
  } finally {
    restore();
  }
});

test('exports filtered XLSX records with correct cell types', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'xlsx', scope: 'filtered', filters: amountFilter, sort: [], columns: [] },
    });
    const { job: completed, buffer } = await finishJob(job);
    assert.equal(completed.status, 'completed');
    assert.match(completed.contentType, /spreadsheetml\.sheet/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet('Data');
    assert.equal(sheet.getRow(2).getCell(1).value, 'South');
    assert.equal(sheet.getRow(2).getCell(2).type, ExcelJS.ValueType.Number);
    assert.equal(sheet.getRow(2).getCell(2).value, 250.5);
    assert.equal(sheet.getRow(2).getCell(3).numFmt, 'yyyy-mm-dd');
    assert.equal(sheet.rowCount, 3);
  } finally {
    restore();
  }
});

test('exports a filtered PDF report', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'pdf', scope: 'filtered', filters: amountFilter, sort: [], columns: [] },
    });
    const { job: completed, buffer } = await finishJob(job);
    assert.equal(completed.status, 'completed');
    assert.match(completed.contentType, /application\/pdf/);
    assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(buffer.length > 1000);
  } finally {
    restore();
  }
});

test('exports selected records and the current visible table page', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const selected = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'csv', scope: 'selected', rowIds: [rows[0]._id.toString(), rows[3]._id.toString()] },
    });
    const selectedResult = await finishJob(selected);
    assert.equal(selectedResult.job.totalRows, 2);
    assert.match(selectedResult.buffer.toString('utf8'), /North,100/);
    assert.match(selectedResult.buffer.toString('utf8'), /East,not numeric/);

    const visible = createExportJob({
      ownerId,
      datasetId,
      options: {
        format: 'csv',
        scope: 'visible',
        filters: { logic: 'and', conditions: [{ column: 'amount', operator: 'greaterThanOrEqual', value: '0' }] },
        page: 1,
        limit: 2,
      },
    });
    const visibleResult = await finishJob(visible);
    assert.equal(visibleResult.job.totalRows, 2);
    assert.equal(visibleResult.job.processedRows, 2);
    const lines = visibleResult.buffer.toString('utf8').trimEnd().split('\r\n');
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^North,/);
    assert.match(lines[2], /^South,/);
  } finally {
    restore();
  }
});

test('complete dataset exports ignore active filters', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'csv', scope: 'all', filters: amountFilter, sort: [], columns: [] },
    });
    const { job: completed, buffer } = await finishJob(job);
    assert.equal(completed.totalRows, 6);
    assert.equal(buffer.toString('utf8').trimEnd().split('\r\n').length, 7);
  } finally {
    restore();
  }
});

test('rejects exports for datasets the user does not own', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    assert.equal(await startDatasetExport({ ownerId: otherOwnerId, datasetId: datasetId.toString(), options: { format: 'csv' } }), null);
    const job = createExportJob({ ownerId, datasetId, options: { format: 'csv', scope: 'all' } });
    assert.equal(getOwnedExportJob({ jobId: job.id, ownerId: otherOwnerId, datasetId: datasetId.toString() }), null);
    assert.equal(getOwnedExportJob({ jobId: job.id, ownerId, datasetId: new mongoose.Types.ObjectId().toString() }), null);
    assert.equal(getExportJob(job.id).id, job.id);
    if (getExportJob(job.id).filePath) await rm(getExportJob(job.id).filePath, { force: true });
  } finally {
    restore();
  }
});

test('records failures without exposing unrelated dataset data', async () => {
  const restore = installFakeModels(dataset, rows);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      options: { format: 'csv', scope: 'filtered', filters: { logic: 'and', conditions: [{ column: 'missing', operator: 'equals', value: 'x' }] } },
    });
    const completed = await runExportJob(job.id);
    assert.equal(completed.status, 'failed');
    assert.match(completed.error, /not part of this dataset/);
    assert.equal(completed.filePath, '');
  } finally {
    restore();
  }
});

test('exports only the selected worksheet through a background job', async () => {
  const sheetId = new mongoose.Types.ObjectId();
  const sheet = {
    _id: sheetId,
    datasetId,
    ownerId,
    name: 'Claims',
    isDefault: false,
    columns: ['name', 'amount', 'recorded', 'active'],
    rowCount: 2,
  };
  const sheetRows = [
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 0, rowData: { name: 'Claim A', amount: '500', recorded: '2024-05-01', active: 'true' } },
    { _id: new mongoose.Types.ObjectId(), datasetId, sheetId, rowIndex: 1, rowData: { name: 'Claim B', amount: '750', recorded: '2024-06-01', active: 'false' } },
  ];
  const restore = installFakeModels(dataset, sheetRows, [sheet]);
  try {
    const job = createExportJob({
      ownerId,
      datasetId,
      sheetId: sheetId.toString(),
      options: { format: 'csv', scope: 'filtered', filters: { logic: 'and', conditions: [] }, sort: [], columns: [] },
    });
    assert.equal(getExportJob(job.id).sheetId, sheetId.toString());
    const { job: completed, buffer } = await finishJob(job);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.totalRows, 2);
    assert.equal(buffer.toString('utf8'),
      'name,amount,recorded,active\r\n'
      + 'Claim A,500,01/05/2024,true\r\n'
      + 'Claim B,750,01/06/2024,false\r\n');
  } finally {
    restore();
  }
});

test('rejects export jobs for a worksheet owned by another user', async () => {
  const sheetId = new mongoose.Types.ObjectId();
  const foreignSheet = {
    _id: sheetId,
    datasetId,
    ownerId: otherOwnerId,
    name: 'Private',
    isDefault: false,
    columns: ['name', 'amount', 'recorded', 'active'],
    rowCount: 1,
  };
  const restore = installFakeModels(dataset, rows, [foreignSheet]);
  try {
    const job = await startDatasetExport({
      ownerId,
      datasetId: datasetId.toString(),
      sheetId: sheetId.toString(),
      options: { format: 'csv', scope: 'filtered' },
    });
    assert.equal(job, null);
  } finally {
    restore();
  }
});
