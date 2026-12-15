import mongoose from 'mongoose';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { openDatasetCsvExport } from '../services/csvExport.service.js';

const exportQuerySchema = z.object({
  format: z.enum(['csv']).default('csv'),
}).strict();

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

function validationError(error) {
  const responseError = new Error('Only CSV dataset export is supported.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

export async function exportDataset(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const parsed = exportQuerySchema.safeParse(request.query);
  if (!parsed.success) throw validationError(parsed.error);

  const file = await openDatasetCsvExport({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!file) throw notFoundError();

  response.status(200).set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file.filename}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });

  try {
    await pipeline(Readable.from(file.csv), response);
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      console.error('CSV export stream failed:', error.message);
      return;
    }
    throw error;
  }
}
