import mongoose from 'mongoose';
import { z } from 'zod';
import {
  createDataset,
  deleteDataset,
  getDataset,
  getDatasetRow,
  getWorkbookSheets,
  listDatasets,
  updateDatasetPreferences as updateDatasetPreferencesInStore,
} from '../services/dataset.service.js';
import {
  getColumnMetadata,
  getColumnValueFacets,
  loadQueryContext,
  queryDatasetRowsPage,
} from '../services/datasetQuery.service.js';
import {
  describeFilterSpec,
  isFilterSpecActive,
  parseFilterSpec,
  parseSortSpec,
  validateFilterSpecForDataset,
} from '../services/filterEngine.js';
import { buildQuestionSuggestions } from '../services/questionMatcher.js';

const nameSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
});

const worksheetSchema = z.string().trim().min(1).max(31).optional();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const rowQuerySchema = paginationSchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(300).default(''),
  q: z.string().trim().max(300).optional(),
  filters: z.string().max(20000).optional(),
  sort: z.string().max(4000).optional(),
  sheetId: z.string().max(50).optional(),
});

const columnValuesSchema = z.object({
  q: z.string().trim().max(300).default(''),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  filters: z.string().max(20000).optional(),
  sheetId: z.string().max(50).optional(),
});

const preferencesSchema = z.object({
  dateFormat: z.enum(['auto', 'day-first', 'month-first']),
}).strict();

const datasetListSchema = paginationSchema.extend({
  search: z.string().trim().max(100).default(''),
  sortBy: z.enum(['createdAt', 'name']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

function validationError(error) {
  const responseError = new Error('Please check the provided information.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

function notFoundError() {
  const error = new Error('Dataset not found.');
  error.statusCode = 404;
  return error;
}

export async function uploadDataset(request, response) {
  const nameResult = nameSchema.safeParse({ name: request.body?.name });
  if (!nameResult.success) throw validationError(nameResult.error);
  const worksheetResult = worksheetSchema.safeParse(request.body?.worksheet);
  if (!worksheetResult.success) throw validationError(worksheetResult.error);

  const result = await createDataset({
    ownerId: request.authUserId,
    requestedName: nameResult.data.name,
    file: request.file,
    worksheet: worksheetResult.data,
  });
  response.status(201).json({ success: true, ...result });
}

export async function listWorkbookSheets(request, response) {
  const sheets = await getWorkbookSheets(request.file);
  response.json({ success: true, sheets });
}

export async function listOwnedDatasets(request, response) {
  const paginationResult = datasetListSchema.safeParse(request.query);
  if (!paginationResult.success) throw validationError(paginationResult.error);

  const result = await listDatasets({
    ownerId: request.authUserId,
    ...paginationResult.data,
  });
  response.json({ success: true, ...result });
}

export async function listDatasetRows(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const paginationResult = rowQuerySchema.safeParse(request.query);
  if (!paginationResult.success) throw validationError(paginationResult.error);

  const context = await loadQueryContext({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: paginationResult.data.sheetId,
  });
  if (!context) throw notFoundError();

  const spec = validateFilterSpecForDataset(
    parseFilterSpec(paginationResult.data.filters),
    context.columnTypes,
  );
  const sort = parseSortSpec(paginationResult.data.sort, context.dataset.columns);
  const search = paginationResult.data.search || paginationResult.data.q || '';

  const result = await queryDatasetRowsPage({
    context,
    spec,
    search,
    sort,
    page: paginationResult.data.page,
    limit: paginationResult.data.limit,
  });
  response.json({
    success: true,
    ...result,
    filters: {
      spec,
      summary: describeFilterSpec(spec, context.columnTypes),
      active: isFilterSpecActive(spec),
      totalRows: context.dataset.rowCount,
      filteredRows: result.pagination.total,
    },
  });
}

export async function listDatasetColumns(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const context = await loadQueryContext({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.query.sheetId,
  });
  if (!context) throw notFoundError();
  response.json({
    success: true,
    columns: getColumnMetadata(context),
    rowCount: context.dataset.rowCount,
  });
}

export async function listColumnValues(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const parsed = columnValuesSchema.safeParse(request.query);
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
  const facets = await getColumnValueFacets({
    context,
    column: decodeURIComponent(request.params.column),
    search: parsed.data.q,
    offset: parsed.data.offset,
    limit: parsed.data.limit,
    spec,
  });
  response.json({ success: true, ...facets });
}

export async function getOwnedDatasetRow(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)
    || !mongoose.isValidObjectId(request.params.rowId)) throw notFoundError();

  const row = await getDatasetRow({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    rowId: request.params.rowId,
  });
  if (!row) throw notFoundError();
  response.json({ success: true, row });
}

export async function getOwnedDataset(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const dataset = await getDataset({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!dataset) throw notFoundError();
  response.json({
    success: true,
    dataset: {
      ...dataset,
      suggestedQuestions: buildQuestionSuggestions(dataset.columnMetadata || []),
    },
  });
}

export async function updateDatasetPreferences(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();
  const parsed = preferencesSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);

  const updated = await updateDatasetPreferencesInStore({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    dateFormat: parsed.data.dateFormat,
  });
  if (!updated) throw notFoundError();
  response.json({ success: true, preferences: updated });
}

export async function deleteOwnedDataset(request, response) {
  if (!mongoose.isValidObjectId(request.params.datasetId)) throw notFoundError();

  const deleted = await deleteDataset({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  if (!deleted) throw notFoundError();
  response.json({ success: true, message: 'Dataset deleted successfully.' });
}
