import api from './api.js';
import { filtersToQuery, sortToQuery } from '../components/filterEngine.js';

const POLL_INTERVAL_MS = 700;
const MAX_WAIT_MS = 10 * 60 * 1000;

export async function startExportJob(datasetId, options = {}) {
  const body = {
    format: options.format || 'csv',
    scope: options.scope || 'filtered',
    ...(options.columns?.length ? { columns: options.columns } : {}),
    ...(options.filters ? { filters: options.filters } : {}),
    ...(options.sort?.length ? { sort: options.sort } : {}),
    ...(options.rowIds?.length ? { rowIds: options.rowIds } : {}),
    ...(options.scope === 'visible' ? { page: options.page || 1, limit: options.limit || 20 } : {}),
    ...(options.search ? { search: options.search } : {}),
    ...(options.sheetId ? { sheetId: options.sheetId } : {}),
  };
  const { data } = await api.post(`/datasets/${datasetId}/exports`, body, { timeout: 30000 });
  return data.job;
}

export async function getExportJob(datasetId, jobId) {
  const { data } = await api.get(`/datasets/${datasetId}/exports/${jobId}`, { timeout: 30000 });
  return data.job;
}

export async function downloadExportJob(datasetId, jobId, fallbackFilename = 'vozinsight-export') {
  const response = await api.get(`/datasets/${datasetId}/exports/${jobId}/download`, {
    responseType: 'blob',
    timeout: 180000,
  });
  const disposition = response.headers['content-disposition'] || '';
  const filename = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
    ? decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(disposition)[1])
    : /filename="([^"]+)"/i.exec(disposition)?.[1] || fallbackFilename;
  const url = window.URL.createObjectURL(response.data);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
  }
  return filename;
}

export async function deleteExportJob(datasetId, jobId) {
  await api.delete(`/datasets/${datasetId}/exports/${jobId}`, { timeout: 30000 });
}

export async function runExportWithProgress(datasetId, options, { onProgress, signal } = {}) {
  const job = await startExportJob(datasetId, options);
  if (onProgress) onProgress(job);
  const startedAt = Date.now();
  while (job.status === 'queued' || job.status === 'processing') {
    if (signal?.aborted) {
      await deleteExportJob(datasetId, job.id).catch(() => {});
      throw new DOMException('Export cancelled.', 'AbortError');
    }
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      await deleteExportJob(datasetId, job.id).catch(() => {});
      throw new Error('The export took too long. Please try a smaller scope.');
    }
    await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
    if (signal?.aborted) {
      await deleteExportJob(datasetId, job.id).catch(() => {});
      throw new DOMException('Export cancelled.', 'AbortError');
    }
    const latest = await getExportJob(datasetId, job.id);
    job.status = latest.status;
    job.progress = latest.progress;
    job.processedRows = latest.processedRows;
    job.totalRows = latest.totalRows;
    job.error = latest.error;
    job.filename = latest.filename;
    if (onProgress) onProgress({ ...job });
  }
  if (job.status === 'failed') throw new Error(job.error || 'The export could not be completed.');
  return job;
}

export { filtersToQuery, sortToQuery };
