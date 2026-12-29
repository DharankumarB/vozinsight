import api from './api.js';
import { buildRowsParams } from './filterApi.js';

export async function fetchSheets(datasetId) {
  const { data } = await api.get(`/datasets/${datasetId}/sheets`, { timeout: 30000 });
  return data;
}

export async function createSheet(datasetId, name, columns) {
  const { data } = await api.post(`/datasets/${datasetId}/sheets`, { name, columns }, { timeout: 30000 });
  return data.sheet;
}

export async function renameSheet(datasetId, sheetId, name) {
  const { data } = await api.patch(`/datasets/${datasetId}/sheets/${sheetId}`, { name }, { timeout: 30000 });
  return data.sheet;
}

export async function duplicateSheet(datasetId, sheetId) {
  const { data } = await api.post(`/datasets/${datasetId}/sheets/${sheetId}/duplicate`, {}, { timeout: 120000 });
  return data.sheet;
}

export async function deleteSheet(datasetId, sheetId) {
  await api.delete(`/datasets/${datasetId}/sheets/${sheetId}`, { timeout: 30000 });
}

export async function updateSheetLayout(datasetId, sheetId, layout) {
  const { data } = await api.patch(`/datasets/${datasetId}/sheets/${sheetId}/layout`, layout, { timeout: 30000 });
  return data.sheet;
}

export async function updateSheetCells(datasetId, sheetId, updates) {
  const { data } = await api.patch(`/datasets/${datasetId}/sheets/${sheetId}/cells`, { updates }, { timeout: 60000 });
  return data;
}

export async function updateSheetFormatting(datasetId, sheetId, updates) {
  const { data } = await api.patch(`/datasets/${datasetId}/sheets/${sheetId}/formatting`, { updates }, { timeout: 60000 });
  return data;
}

/**
 * Replaces the worksheet's merged rectangles.
 *
 * `ranges` is the complete list the sheet should end up with, so merging and
 * unmerging are one call. When a new merge would hide cells that hold data the
 * server answers 409 with `details.affected` instead of writing anything; the
 * caller shows those cells and retries with `confirm: true`.
 */
export async function updateSheetMerges(datasetId, sheetId, ranges, { confirm = false } = {}) {
  const { data } = await api.put(
    `/datasets/${datasetId}/sheets/${sheetId}/merges`,
    { ranges, confirm },
    { timeout: 30000 },
  );
  return data;
}

/** Saved filter/sort views. Every call is scoped to one worksheet by the server. */
export async function listFilterViews(datasetId, sheetId) {
  const { data } = await api.get(`/datasets/${datasetId}/sheets/${sheetId}/views`, { timeout: 30000 });
  return data;
}

export async function createFilterView(datasetId, sheetId, payload) {
  const { data } = await api.post(`/datasets/${datasetId}/sheets/${sheetId}/views`, payload, { timeout: 30000 });
  return data;
}

export async function renameFilterView(datasetId, sheetId, viewId, name) {
  const { data } = await api.patch(
    `/datasets/${datasetId}/sheets/${sheetId}/views/${viewId}/rename`,
    { name },
    { timeout: 30000 },
  );
  return data;
}

export async function deleteFilterView(datasetId, sheetId, viewId) {
  await api.delete(`/datasets/${datasetId}/sheets/${sheetId}/views/${viewId}`, { timeout: 30000 });
}

export async function getFilterView(datasetId, sheetId, viewId) {
  const { data } = await api.get(`/datasets/${datasetId}/sheets/${sheetId}/views/${viewId}`, { timeout: 30000 });
  return data;
}

export async function fetchSheetRows(datasetId, sheetId, { page = 1, limit = 200, search = '', filters, sort = [] } = {}) {
  const params = buildRowsParams({ page, limit, search, filters, sort });
  if (sheetId) params.sheetId = sheetId;
  const { data } = await api.get(`/datasets/${datasetId}/rows`, { params, timeout: 60000 });
  return data;
}
