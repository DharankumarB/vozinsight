import mongoose from 'mongoose';
import { z } from 'zod';
import {
  getCompletedExportJob,
  startDatasetExport,
  streamExportJobToResponse,
} from '../services/export.service.js';
import { exportJobPublicView, getOwnedExportJob, removeExportJob } from '../services/exportJob.store.js';
import { parseFilterSpec } from '../services/filterEngine.js';

const createExportSchema = z.object({
  format: z.enum(['csv', 'xlsx', 'pdf']).default('csv'),
  scope: z.enum(['filtered', 'selected', 'all', 'visible']).default('filtered'),
  columns: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  filters: z.unknown().optional(),
  sort: z.array(z.object({
    column: z.string().trim().min(1).max(200),
    direction: z.enum(['asc', 'desc']),
  }).strict()).max(5).optional(),
  rowIds: z.array(z.string().max(50)).max(100000).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(20),
  search: z.string().trim().max(300).optional(),
  sheetId: z.string().max(50).optional(),
}).strict();

function validationError(error) {
  const responseError = new Error('Please check the export options.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

export async function createDatasetExport(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const parsed = createExportSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);

  const job = await startDatasetExport({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: parsed.data.sheetId,
    options: {
      ...parsed.data,
      filters: parseFilterSpec(parsed.data.filters),
    },
  });
  if (!job) throw notFoundError();
  response.status(202).json({ success: true, job });
}

export async function getDatasetExportJob(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const job = getOwnedExportJob({
    jobId: request.params.jobId,
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!job) throw notFoundError();
  response.json({ success: true, job: exportJobPublicView(job) });
}

export async function downloadDatasetExportJob(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const job = await getCompletedExportJob({
    jobId: request.params.jobId,
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!job) throw notFoundError();
  if (job.status !== 'completed') {
    const error = new Error('This export is not ready for download.');
    error.statusCode = 409;
    throw error;
  }
  try {
    await streamExportJobToResponse({ job, response });
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      console.error('Export download failed:', error.message);
      return;
    }
    throw error;
  }
}

export async function deleteDatasetExportJob(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const job = getOwnedExportJob({
    jobId: request.params.jobId,
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!job) throw notFoundError();
  removeExportJob(job.id);
  response.json({ success: true, message: 'Export removed.' });
}
