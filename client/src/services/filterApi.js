import api from './api.js';
import { filtersToQuery, sortToQuery } from '../components/filterEngine.js';

export async function fetchDatasetColumns(datasetId, sheetId = null) {
  const params = sheetId ? { sheetId } : {};
  const { data } = await api.get(`/datasets/${datasetId}/columns`, { params, timeout: 30000 });
  return data.columns || [];
}

export async function fetchColumnValues(datasetId, column, { q = '', offset = 0, limit = 100, filters, sheetId = null } = {}) {
  const params = { offset, limit };
  if (q) params.q = q;
  if (sheetId) params.sheetId = sheetId;
  const serialized = filtersToQuery(filters);
  if (serialized) params.filters = serialized;
  const { data } = await api.get(`/datasets/${datasetId}/columns/${encodeURIComponent(column)}/values`, {
    params,
    timeout: 60000,
  });
  return data;
}

export function buildRowsParams({ page, limit, search, filters, sort, sheetId = null }) {
  const params = { page, limit };
  if (sheetId) params.sheetId = sheetId;
  if (search) params.search = search;
  const serializedFilters = filtersToQuery(filters);
  if (serializedFilters) params.filters = serializedFilters;
  const serializedSort = sortToQuery(sort);
  if (serializedSort) params.sort = serializedSort;
  return params;
}
