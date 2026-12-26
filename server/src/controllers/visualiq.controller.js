import mongoose from 'mongoose';
import { z } from 'zod';
import { buildVisualIqDashboard } from '../services/visualiq.service.js';
import { parseFilterSpec } from '../services/filterEngine.js';

const dashboardQuerySchema = z.object({
  metric: z.string().trim().min(1).max(100).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  dateColumn: z.string().trim().min(1).max(100).optional(),
  period: z.enum(['day', 'month', 'year']).default('month'),
  filterValue: z.string().max(512).optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  filters: z.string().max(20000).optional(),
  sheetId: z.string().max(50).optional(),
});

function validationError(error) {
  const responseError = new Error('Please check the provided dashboard options.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

export async function getVisualIqDashboard(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const query = dashboardQuerySchema.safeParse(request.query);
  if (!query.success) throw validationError(query.error);

  const data = await buildVisualIqDashboard({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    query: query.data,
    filters: parseFilterSpec(query.data.filters),
    sheetId: query.data.sheetId,
  });
  if (!data) throw notFoundError();

  response.json({ success: true, data });
}
