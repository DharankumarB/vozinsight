import mongoose from 'mongoose';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import {
  createFilterPredicate,
  createRefComparator,
  createSearchPredicate,
  isFilterSpecActive,
  normalizeColumnType,
  resolveColumnTypes,
  valueForDisplay,
} from './filterEngine.js';

const EXPORT_BATCH_SIZE = 500;
const VALUE_FACET_LIMIT = 5000;
const VALUE_PAGE_LIMIT = 200;

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/**
 * Loads the owned dataset and resolves the column types used by every filter,
 * sort, and export path. Returns null when the dataset is not owned by the user.
 */
export async function loadQueryContext({ ownerId, datasetId }) {
  if (!mongoose.isValidObjectId(datasetId)) return null;
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount columnMetadata profilingSummary healthScore scoreBreakdown insights relationships status profiledAt createdAt')
    .lean();
  if (!dataset) return null;
  let sampleRows = [];
  if (!Array.isArray(dataset.columnMetadata) || dataset.columnMetadata.length === 0) {
    const samples = await DatasetRow.find({ datasetId: dataset._id })
      .select('rowData')
      .limit(200)
      .lean();
    sampleRows = samples.map((document) => document.rowData || {});
  }
  return {
    dataset,
    columnTypes: resolveColumnTypes(dataset, sampleRows),
  };
}

function rowCursor(datasetId) {
  return DatasetRow.find({ datasetId })
    .select('rowIndex rowData')
    .sort({ rowIndex: 1, _id: 1 })
    .lean()
    .cursor({ batchSize: 500 });
}

async function collectRowRefs({ context, spec, search = '', sort = [] }) {
  const predicate = createFilterPredicate({ columnTypes: context.columnTypes, spec });
  const searchPredicate = createSearchPredicate(context.dataset.columns, search);
  const sortColumns = [...new Set(sort.map((entry) => entry.column))];
  const refs = [];
  const cursor = rowCursor(context.dataset._id);
  try {
    for await (const document of cursor) {
      const row = document.rowData || {};
      if (!searchPredicate(row) || !predicate(row)) continue;
      const sortValues = {};
      for (const column of sortColumns) sortValues[column] = row[column];
      refs.push({
        id: document._id.toString(),
        rowIndex: document.rowIndex,
        sortValues,
      });
    }
  } finally {
    await cursor.close();
  }
  refs.sort(createRefComparator({ columnTypes: context.columnTypes, sort }));
  return refs;
}

async function fetchRowsByIds(ids) {
  if (ids.length === 0) return new Map();
  const documents = await DatasetRow.find({ _id: { $in: ids } })
    .select('rowIndex rowData')
    .lean();
  return new Map(documents.map((document) => [document._id.toString(), document]));
}

function toRowPayload(document, datasetId) {
  return {
    id: document._id.toString(),
    datasetId: datasetId.toString(),
    rowIndex: document.rowIndex,
    rowData: document.rowData || {},
  };
}

export async function countFilteredRows({ context, spec, search = '' }) {
  if (!isFilterSpecActive(spec) && !search) {
    return DatasetRow.countDocuments({ datasetId: context.dataset._id });
  }
  const refs = await collectRowRefs({ context, spec, search, sort: [] });
  return refs.length;
}

export async function queryDatasetRowsPage({ context, spec, search = '', sort = [], page = 1, limit = 20 }) {
  const dataset = context.dataset;
  const hasConditions = isFilterSpecActive(spec) || Boolean(search);
  const offset = (page - 1) * limit;

  if (!hasConditions && sort.length === 0) {
    const [documents, total] = await Promise.all([
      DatasetRow.find({ datasetId: dataset._id })
        .select('rowIndex rowData')
        .sort({ rowIndex: 1, _id: 1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      DatasetRow.countDocuments({ datasetId: dataset._id }),
    ]);
    return {
      rows: documents.map((document) => toRowPayload(document, dataset._id)),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        datasetTotal: dataset.rowCount,
        search: search || '',
        columnsSearched: dataset.columns,
        filtered: false,
        sort,
      },
    };
  }

  const refs = await collectRowRefs({ context, spec, search, sort });
  const pageRefs = refs.slice(offset, offset + limit);
  const documents = await fetchRowsByIds(pageRefs.map((reference) => reference.id));
  const rows = pageRefs
    .map((reference) => documents.get(reference.id))
    .filter(Boolean)
    .map((document) => toRowPayload(document, dataset._id));
  return {
    rows,
    pagination: {
      page,
      limit,
      total: refs.length,
      pages: Math.ceil(refs.length / limit),
      datasetTotal: dataset.rowCount,
      search: search || '',
      columnsSearched: dataset.columns,
      filtered: true,
      sort,
    },
  };
}

/**
 * Streams matching rows in final sort order. The generator yields row documents
 * shaped as `{ id, rowIndex, rowData }` and is safe for very large datasets.
 */
export async function* streamDatasetRows({ context, spec, search = '', sort = [] }) {
  const dataset = context.dataset;
  const predicate = createFilterPredicate({ columnTypes: context.columnTypes, spec });
  const searchPredicate = createSearchPredicate(dataset.columns, search);

  if (sort.length === 0) {
    const cursor = rowCursor(dataset._id);
    try {
      for await (const document of cursor) {
        const row = document.rowData || {};
        if (!searchPredicate(row) || !predicate(row)) continue;
        yield toRowPayload(document, dataset._id);
      }
    } finally {
      await cursor.close();
    }
    return;
  }

  const refs = await collectRowRefs({ context, spec, search, sort });
  for (let start = 0; start < refs.length; start += EXPORT_BATCH_SIZE) {
    const batch = refs.slice(start, start + EXPORT_BATCH_SIZE);
    const documents = await fetchRowsByIds(batch.map((reference) => reference.id));
    for (const reference of batch) {
      const document = documents.get(reference.id);
      if (document) yield toRowPayload(document, dataset._id);
    }
  }
}

export async function getRowsByIds({ context, ids = [], columns = null }) {
  const validIds = [...new Set(ids.filter((id) => mongoose.isValidObjectId(id)))];
  if (validIds.length === 0) return [];
  const documents = await DatasetRow.find({
    _id: { $in: validIds },
    datasetId: context.dataset._id,
  })
    .select('rowIndex rowData')
    .sort({ rowIndex: 1, _id: 1 })
    .lean();
  return documents.map((document) => {
    const rowData = columns
      ? Object.fromEntries(columns.map((column) => [column, document.rowData?.[column]]))
      : document.rowData || {};
    return {
      id: document._id.toString(),
      datasetId: context.dataset._id.toString(),
      rowIndex: document.rowIndex,
      rowData,
    };
  });
}

export async function getColumnValueFacets({
  context,
  column,
  search = '',
  offset = 0,
  limit = 50,
  spec = null,
}) {
  const dataset = context.dataset;
  if (!dataset.columns.includes(column)) {
    throw requestError(`Column "${column}" is not part of this dataset.`);
  }
  const type = normalizeColumnType(context.columnTypes.get(column) || 'string');
  const predicate = createFilterPredicate({
    columnTypes: context.columnTypes,
    spec: spec && Array.isArray(spec.conditions)
      ? { logic: spec.logic, conditions: spec.conditions.filter((condition) => condition.column !== column) }
      : { logic: 'and', conditions: [] },
  });
  const counts = new Map();
  let truncatedValues = false;
  const cursor = rowCursor(dataset._id);
  try {
    for await (const document of cursor) {
      const row = document.rowData || {};
      if (!predicate(row)) continue;
      const value = row[column];
      if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
        continue;
      }
      const key = valueForDisplay(value, type);
      if (!counts.has(key)) {
        if (counts.size >= VALUE_FACET_LIMIT) {
          truncatedValues = true;
          continue;
        }
        counts.set(key, 0);
      }
      counts.set(key, counts.get(key) + 1);
    }
  } finally {
    await cursor.close();
  }

  const normalizedSearch = String(search || '').trim().toLocaleLowerCase('en-US');
  const entries = [...counts.entries()]
    .filter(([value]) => !normalizedSearch || value.toLocaleLowerCase('en-US').includes(normalizedSearch))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'en'));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.min(VALUE_PAGE_LIMIT, Math.max(1, Number(limit) || 50));
  return {
    column,
    type,
    values: entries.slice(safeOffset, safeOffset + safeLimit).map(([value, count]) => ({ value, count })),
    total: entries.length,
    offset: safeOffset,
    limit: safeLimit,
    truncatedValues,
    hasMore: safeOffset + safeLimit < entries.length,
  };
}

export function getColumnMetadata(context) {
  const metadataByName = new Map(
    (context.dataset.columnMetadata || []).map((column) => [column.name, column]),
  );
  return context.dataset.columns.map((name) => {
    const metadata = metadataByName.get(name) || {};
    return {
      name,
      type: normalizeColumnType(context.columnTypes.get(name) || metadata.type || 'string'),
      semanticType: metadata.semanticType || null,
      isIdentifier: metadata.isIdentifier === true,
      uniqueCount: Number(metadata.uniqueCount || 0),
      missingCount: Number(metadata.missingCount || 0),
    };
  });
}

export { dateRangeToFilterSpec } from './filterEngine.js';
