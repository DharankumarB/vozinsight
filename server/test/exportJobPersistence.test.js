import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  createExportJob,
  exportJobPublicView,
  flushExportJobStore,
  getExportJob,
  getOwnedExportJob,
  hydrateExportJobs,
  recoverInterruptedJobs,
  removeExportJob,
  resetExportJobStore,
  setExportJobStoreFile,
  updateExportJob,
} from '../src/services/exportJob.store.js';

async function withStore(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vozinsight-jobs-'));
  setExportJobStoreFile(path.join(directory, 'jobs.json'));
  try {
    await run();
  } finally {
    await flushExportJobStore();
    resetExportJobStore();
    await rm(directory, { recursive: true, force: true });
  }
}

test('persists export jobs across a simulated restart', async () => {
  await withStore(async () => {
    const ownerId = '64b000000000000000000001';
    const datasetId = '64b000000000000000000002';
    const sheetId = '64b000000000000000000003';

    const job = createExportJob({
      ownerId,
      datasetId,
      sheetId,
      options: { format: 'xlsx', scope: 'filtered', filters: { logic: 'and', conditions: [] } },
    });
    updateExportJob(job.id, { status: 'processing', progress: 40, processedRows: 4, totalRows: 10 });
    await flushExportJobStore();

    // Simulate a process restart: drop the in-memory map, then rehydrate.
    resetExportJobStore();
    assert.equal(getExportJob(job.id), null);

    const restored = await hydrateExportJobs();
    assert.equal(restored, 1);

    const reloaded = getExportJob(job.id);
    assert.equal(reloaded.status, 'processing');
    assert.equal(reloaded.progress, 40);
    assert.equal(reloaded.processedRows, 4);
    assert.equal(reloaded.totalRows, 10);
    assert.equal(reloaded.sheetId, sheetId);
    assert.equal(reloaded.ownerId, ownerId);
  });
});

test('recovers jobs interrupted by a restart instead of leaving them processing', async () => {
  await withStore(async () => {
    const job = createExportJob({
      ownerId: '64b000000000000000000001',
      datasetId: '64b000000000000000000002',
      options: { format: 'csv', scope: 'filtered' },
    });
    updateExportJob(job.id, { status: 'processing', progress: 12 });
    await flushExportJobStore();

    resetExportJobStore();
    await hydrateExportJobs();

    const recovered = recoverInterruptedJobs();
    assert.equal(recovered, 1);

    const reloaded = getExportJob(job.id);
    assert.equal(reloaded.status, 'failed');
    assert.match(reloaded.error, /interrupted/i);
  });
});

test('keeps ownership checks after a restart', async () => {
  await withStore(async () => {
    const ownerId = '64b000000000000000000001';
    const otherOwnerId = '64b000000000000000000009';
    const datasetId = '64b000000000000000000002';

    const job = createExportJob({ ownerId, datasetId, options: { format: 'csv', scope: 'filtered' } });
    updateExportJob(job.id, { status: 'completed', filename: 'export.csv', filePath: '/tmp/export.csv' });
    await flushExportJobStore();

    resetExportJobStore();
    await hydrateExportJobs();

    assert.equal(getOwnedExportJob({ jobId: job.id, ownerId, datasetId }).id, job.id);
    assert.equal(getOwnedExportJob({ jobId: job.id, ownerId: otherOwnerId, datasetId }), null);
    assert.equal(
      getOwnedExportJob({ jobId: job.id, ownerId, datasetId: '64b000000000000000000008' }),
      null,
    );

    const view = exportJobPublicView(getExportJob(job.id));
    assert.equal(view.status, 'completed');
    assert.match(view.downloadUrl, new RegExp(job.id));
  });
});

test('removing a job removes it from disk too', async () => {
  await withStore(async () => {
    const job = createExportJob({
      ownerId: '64b000000000000000000001',
      datasetId: '64b000000000000000000002',
      options: { format: 'csv', scope: 'filtered' },
    });
    await flushExportJobStore();

    assert.equal(removeExportJob(job.id), true);
    await flushExportJobStore();

    resetExportJobStore();
    await hydrateExportJobs();
    assert.equal(getExportJob(job.id), null);
  });
});
