import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';

const JOB_TTL_MS = 30 * 60 * 1000;
const MAX_JOBS = 500;
const jobs = new Map();

function sameId(left, right) {
  return String(left) === String(right);
}

function sweepExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (job.expiresAt <= now) {
      if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
      jobs.delete(id);
    }
  }
  if (jobs.size >= MAX_JOBS) {
    const removable = [...jobs.values()]
      .filter((job) => job.status === 'completed' || job.status === 'failed')
      .sort((left, right) => left.createdAt - right.createdAt);
    for (const job of removable.slice(0, jobs.size - MAX_JOBS + 1)) {
      if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
      jobs.delete(job.id);
    }
  }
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
  return job;
}

export function removeExportJob(jobId) {
  const job = jobs.get(String(jobId));
  if (!job) return false;
  if (job.filePath) rm(job.filePath, { force: true }).catch(() => {});
  jobs.delete(job.id);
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

export { JOB_TTL_MS };
