import mongoose from 'mongoose';
import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import Dataset from '../models/Dataset.js';
import { streamXlsxAnalysisReport } from '../services/xlsxReport.service.js';
import { parseFilterSpec } from '../services/filterEngine.js';

const querySchema = z.object({
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  dateColumn: z.string().trim().min(1).max(100).optional(),
  period: z.enum(['day', 'month', 'year']).default('month'),
  filters: z.string().max(20000).optional(),
  sheetId: z.string().max(50).optional(),
}).strict().refine((query) => !query.startDate || !query.endDate || query.startDate <= query.endDate, {
  message: 'Start date must be on or before end date.',
  path: ['startDate'],
});

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

export async function exportAnalysisWorkbook(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const parsed = querySchema.safeParse(request.query);
  if (!parsed.success) {
    const error = new Error('Please check the report export options.');
    error.statusCode = 400;
    error.details = parsed.error.flatten().fieldErrors;
    throw error;
  }
  const dataset = await Dataset.findOne({ _id: request.params.datasetId, ownerId: request.authUserId })
    .select('_id profiledAt profilingSummary')
    .lean();
  if (!dataset) throw notFoundError();
  if (!dataset.profiledAt || !dataset.profilingSummary) {
    const error = new Error('Dataset profile is unavailable. Run profiling first.');
    error.statusCode = 409;
    throw error;
  }
  const output = new PassThrough();
  const filename = `vozinsight-analysis-${request.params.datasetId}.xlsx`;
  response.status(200).set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const transfer = pipeline(output, response);
  try {
    const found = await streamXlsxAnalysisReport({
      ownerId: request.authUserId,
      datasetId: request.params.datasetId,
      query: parsed.data,
      filters: parseFilterSpec(parsed.data.filters),
      sheetId: parsed.data.sheetId,
      output,
    });
    if (!found) throw notFoundError();
    await transfer;
  } catch (error) {
    output.destroy(error);
    await transfer.catch(() => {});
    if (response.headersSent || response.destroyed) {
      console.error('XLSX report export failed:', error.message);
      return;
    }
    throw error;
  }
}
