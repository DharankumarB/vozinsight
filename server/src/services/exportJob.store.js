import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const JOB_TTL_MS = 30 * 60 * 1000;
const MAX_JOBS = 500;

const jobs = new Map();

let storeFile = path.join(tmpdir(), 'vozinsight-export-jobs', 'jobs.json');
let loaded = false;
let writeQueue = Promise.resolve();

/**
 * Overrides where job records are persisted. Used by tests to isolate state.
 */
export function setExportJobStoreFile(filePath) {
  storeFile = filePath;
  loaded = false;
  jobs.clear();
}

export function resetExportJobStore() {
  jobs.clear();
  loaded = false;
}

export { JOB_TTL_MS };

function sameId(left, right) {
  return String(left) === String(right);
}

async function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await readFile(storeFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const record of parsed) {
        if (record && typeof record.id === 'string') jobs.set(record.id, record);
      }
    }
  } catch (error) {
    // A missing or unreadable store simply starts empty; job loss is preferable
    // to refusing to serve exports.
    if (error?.code !== 'ENOENT') {
      console.warn('Export job store could not be read:', error.message);
    }
  }
}

/**
 * Serialises writes so concurrent updates cannot interleave and truncate the
 * file. Each write goes to a temporary file and is renamed into place.
 */
function persist() {
  writeQueue = writeQueue.then(async () => {
    const payload = JSON.stringify([...jobs.values()]);
    await mkdir(path.dirname(storeFile), { recursive: true });
    const temporary = `${storeFile}.${process.pid}.tmp`;
    await writeFile(temporary, payload, 'utf8');
    await rename(temporary, storeFile);
  }).catch((error) => {
    console.warn('Export job store could not be written:', error.message);
  });
  return writeQueue;
}

function sweepExpiredJobs() {
  const now = Date.now();
  let changed = false;
  for (const [id, job] of jobs.entries()) {
    if (job.expiresAt <= now) {
      if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
      jobs.delete(id);
      changed = true;
    }
  }
  if (jobs.size >= MAX_JOBS) {
    const removable = [...jobs.values()]
      .filter((job) => job.status === 'completed' || job.status === 'failed')
      .sort((left, right) => left.createdAt - right.createdAt);
    for (const job of removable.slice(0, jobs.size - MAX_JOBS + 1)) {
      if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
      jobs.delete(job.id);
      changed = true;
    }
  }
  if (changed) persist();
}

export function createExportJob({ ownerId, datasetId, sheetId = null, options }) {
  sweepExpiredJobs();
  const now = Date.now();
  const job = {
    id: randomUUID(),
    ownerId: String(ownerId),
    datasetId: String(datasetId),
    sheetId: sheetId ? String(sheetId) : null,
    options,
    status: 'queued',
    progress: 0,
    processedRows: 0,
    totalRows: 0,
    filename: '',
    contentType: '',
    filePath: '',
    error: '',
    createdAt: now,
    updatedAt: now,
    expiresAt: now + JOB_TTL_MS,
  };
  jobs.set(job.id, job);
  persist();
  return job;
}

export function getExportJob(jobId) {
  sweepExpiredJobs();
  return jobs.get(String(jobId)) || null;
}

export function getOwnedExportJob({ jobId, ownerId, datasetId }) {
  const job = getExportJob(jobId);
  if (!job) return null;
  if (!sameId(job.ownerId, ownerId) || !sameId(job.datasetId, datasetId)) return null;
  return job;
}

export function updateExportJob(jobId, patch) {
  const job = jobs.get(String(jobId));
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: Date.now() });
  persist();
  return job;
}

export function removeExportJob(jobId) {
  const job = jobs.get(String(jobId));
  if (!job) return false;
  if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
  jobs.delete(job.id);
  persist();
  return true;
}

export function exportJobPublicView(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    processedRows: job.processedRows,
    totalRows: job.totalRows,
    filename: job.filename,
    error: job.error || null,
    format: job.options?.format || 'csv',
    scope: job.options?.scope || 'filtered',
    createdAt: new Date(job.createdAt).toISOString(),
    expiresAt: new Date(job.expiresAt).toISOString(),
    downloadUrl: job.status === 'completed'
      ? `/api/datasets/${job.datasetId}/exports/${job.id}/download`
      : null,
  };
}

/**
 * Waits for any queued persistence write to finish. Tests use this to assert
 * on what actually reached disk; production does not need to await it.
 */
export function flushExportJobStore() {
  return writeQueue;
}

/**
 * Loads persisted jobs once at boot so exports created before a restart remain
 * visible and downloadable until they expire.
 */
export async function hydrateExportJobs() {
  await ensureLoaded();
  sweepExpiredJobs();
  await writeQueue;
  return jobs.size;
}

/**
 * Marks jobs interrupted by a restart as failed instead of leaving them
 * permanently "processing".
 */
export function recoverInterruptedJobs() {
  let recovered = 0;
  for (const job of jobs.values()) {
    if (job.status === 'processing' || job.status === 'queued') {
      Object.assign(job, {
        status: 'failed',
        error: 'The export was interrupted. Please start it again.',
        updatedAt: Date.now(),
      });
      recovered += 1;
    }
  }
  if (recovered > 0) persist();
  return recovered;
}
