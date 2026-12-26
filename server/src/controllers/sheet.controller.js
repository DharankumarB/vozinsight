import { z } from 'zod';
import {
  createSheet,
  deleteSheet,
  duplicateSheet,
  listSheets,
  renameSheet,
  updateSheetCells,
  updateSheetLayout,
} from '../services/sheet.service.js';

const createSheetSchema = z.object({
  name: z.string().trim().min(1).max(31),
  columns: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
}).strict();

const renameSheetSchema = z.object({ name: z.string().trim().min(1).max(31) }).strict();

const layoutSchema = z.object({
  hiddenRows: z.array(z.number().int().min(0).max(1000000)).max(1000000).optional(),
  hiddenColumns: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  columnWidths: z.record(z.string(), z.number().finite().min(20).max(1000)).optional(),
  rowHeights: z.record(z.string(), z.number().finite().min(10).max(500)).optional(),
  frozenRows: z.number().int().min(0).max(1000).optional(),
  frozenColumns: z.number().int().min(0).max(200).optional(),
}).strict();

const cellsSchema = z.object({
  updates: z.array(z.object({
    rowId: z.string().trim().min(1).max(50),
    column: z.string().trim().min(1).max(200),
    value: z.union([z.string().max(10000), z.number().finite(), z.boolean(), z.null()]),
  }).strict()).min(1).max(2000),
}).strict();

function validationError(error) {
  const responseError = new Error('Please check the worksheet details.');
  responseError.statusCode = 400;
  responseError.details = error.flatten().fieldErrors;
  return responseError;
}

export async function listDatasetSheets(request, response) {
  const result = await listSheets({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
  });
  response.json({ success: true, ...result });
}

export async function createDatasetSheet(request, response) {
  const parsed = createSheetSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const sheet = await createSheet({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    name: parsed.data.name,
    columns: parsed.data.columns,
  });
  response.status(201).json({ success: true, sheet });
}

export async function renameDatasetSheet(request, response) {
  const parsed = renameSheetSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const sheet = await renameSheet({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    name: parsed.data.name,
  });
  response.json({ success: true, sheet });
}

export async function duplicateDatasetSheet(request, response) {
  const sheet = await duplicateSheet({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.status(201).json({ success: true, sheet });
}

export async function deleteDatasetSheet(request, response) {
  const result = await deleteSheet({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function updateDatasetSheetLayout(request, response) {
  const parsed = layoutSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const sheet = await updateSheetLayout({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    layout: parsed.data,
  });
  response.json({ success: true, sheet });
}

export async function updateDatasetSheetCells(request, response) {
  const parsed = cellsSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetCells({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    updates: parsed.data.updates,
  });
  response.json({ success: true, ...result });
}
