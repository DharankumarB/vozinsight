import mongoose from 'mongoose';
import { z } from 'zod';
import { loadQueryContext } from '../services/datasetQuery.service.js';
import { exportDatasetToResponse } from '../services/export.service.js';
import {
  dateRangeToFilterSpec,
  isFilterSpecActive,
  normalizeColumnType,
  parseFilterSpec,
  parseSortSpec,
  validateFilterSpecForDataset,
} from '../services/filterEngine.js';

const exportQuerySchema = z.object({
  format: z.enum(['csv', 'xlsx', 'pdf']).default('csv'),
  scope: z.enum(['filtered', 'selected', 'all', 'visible']).optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  dateColumn: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().max(300).optional(),
  filters: z.string().max(20000).optional(),
  sort: z.string().max(4000).optional(),
  columns: z.string().max(4000).optional(),
  rowIds: z.string().max(40000).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
  sheetId: z.string().max(50).optional(),
}).strict()
  .refine((query) => (!query.startDate && !query.endDate) || Boolean(query.dateColumn), {
    message: 'Select a date column when filtering the export.',
    path: ['dateColumn'],
  })
  .refine((query) => !query.startDate || !query.endDate || query.startDate <= query.endDate, {
    message: 'Start date must be on or before end date.',
    path: ['startDate'],
  });

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

function validationError(error) {
  const responseError = new Error('Please check the export options.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

export async function exportDataset(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const parsed = exportQuerySchema.safeParse(request.query);
  if (!parsed.success) throw validationError(parsed.error);

  const context = await loadQueryContext({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: parsed.data.sheetId,
  });
  if (!context) throw notFoundError();

  const spec = validateFilterSpecForDataset(
    parseFilterSpec(parsed.data.filters),
    context.columnTypes,
  );
  const sort = parseSortSpec(parsed.data.sort, context.dataset.columns);

  let dateRangeSpec = { logic: 'and', conditions: [] };
  if (parsed.data.startDate || parsed.data.endDate) {
    const type = normalizeColumnType(context.columnTypes.get(parsed.data.dateColumn) || 'string');
    if (type !== 'date') {
      const error = new Error('Choose a profiled date column to filter this export.');
      error.statusCode = 400;
      throw error;
    }
    dateRangeSpec = dateRangeToFilterSpec({
      dateColumn: parsed.data.dateColumn,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
    });
    validateFilterSpecForDataset(dateRangeSpec, context.columnTypes);
  }

  const mergedSpec = {
    logic: 'and',
    conditions: [...spec.conditions, ...dateRangeSpec.conditions],
  };
  const columns = parsed.data.columns
    ? parsed.data.columns.split(',').map((column) => column.trim()).filter(Boolean)
    : undefined;
  const rowIds = parsed.data.rowIds
    ? parsed.data.rowIds.split(',').map((id) => id.trim()).filter(Boolean)
    : [];
  const scope = parsed.data.scope
    || (rowIds.length > 0 ? 'selected' : isFilterSpecActive(mergedSpec) || parsed.data.search ? 'filtered' : 'all');

  try {
    await exportDatasetToResponse({
      context,
      options: {
        format: parsed.data.format,
        scope,
        columns,
        filters: mergedSpec,
        sort,
        search: parsed.data.search,
        rowIds,
        page: parsed.data.page,
        limit: parsed.data.limit,
        legacy: true,
      },
      response,
    });
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      console.error('Dataset export failed:', error.message);
      return;
    }
    throw error;
  }
}
