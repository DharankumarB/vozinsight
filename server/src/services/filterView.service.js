import FilterView from '../models/FilterView.js';
import DatasetSheet from '../models/DatasetSheet.js';
import { getSheet } from './sheet.service.js';

const MAX_VIEWS_PER_SHEET = 50;
const MAX_NAME_LENGTH = 100;
const MAX_CONDITIONS = 50;
const MAX_SORT_LEVELS = 10;

/**
 * Every lookup is scoped by owner + dataset + worksheet. A view from another user
 * or another workbook can never be found, renamed, applied or deleted.
 */
function viewQuery({ ownerId, datasetId, sheetId }) {
  return { ownerId, datasetId, sheetId };
}

function publicView(document) {
  if (!document) return null;
  const source = document.toObject ? document.toObject() : document;
  return {
    id: String(source._id),
    name: source.name,
    filters: source.filters || { logic: 'and', conditions: [] },
    sort: source.sort || [],
    columns: source.columns || [],
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };
}

function sanitizeFilters(filters) {
  const conditions = Array.isArray(filters?.conditions) ? filters.conditions : [];
  return {
    logic: filters?.logic === 'or' ? 'or' : 'and',
    conditions: conditions.slice(0, MAX_CONDITIONS).map((condition) => ({
      column: String(condition?.column ?? ''),
      operator: String(condition?.operator ?? ''),
      value: condition?.value ?? '',
      value2: condition?.value2 ?? '',
      values: Array.isArray(condition?.values) ? condition.values.slice(0, 5000) : [],
      caseSensitive: Boolean(condition?.caseSensitive),
    })),
  };
}

function sanitizeSort(sort) {
  if (!Array.isArray(sort)) return [];
  return sort.slice(0, MAX_SORT_LEVELS).map((entry) => ({
    column: String(entry?.column ?? ''),
    direction: entry?.direction === 'desc' ? 'desc' : 'asc',
  }));
}

function normalizeName(name) {
  const trimmed = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) throw Object.assign(new Error('A view name is required.'), { statusCode: 400 });
  if (trimmed.length > MAX_NAME_LENGTH) {
    throw Object.assign(new Error(`View names cannot exceed ${MAX_NAME_LENGTH} characters.`), { statusCode: 400 });
  }
  return trimmed;
}

/** MongoDB duplicate-key error (E11000). */
export function isDuplicateKeyError(error) {
  return error?.code === 11000 || error?.name === 'MongoServerError' && error?.code === 11000;
}

/**
 * Turns a duplicate-key violation into the same controlled 409 the pre-check
 * produces. Without this, two concurrent creates that both pass the pre-check
 * would surface one of them as an unhandled 500.
 */
function conflictFromDuplicate(name) {
  return Object.assign(
    new Error(`A view named "${name}" already exists for this worksheet.`),
    { statusCode: 409 },
  );
}

async function assertUniqueName({ ownerId, datasetId, sheetId, name, excludeId = null }) {
  const filter = { ...viewQuery({ ownerId, datasetId, sheetId }), name };
  if (excludeId) filter._id = { $ne: excludeId };
  const existing = await FilterView.findOne(filter).select('_id');
  if (existing) {
    throw Object.assign(new Error(`A view named \"${name}\" already exists for this worksheet.`), { statusCode: 409 });
  }
}

export async function listFilterViews({ ownerId, datasetId, sheetId }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const views = await FilterView.find(viewQuery({ ownerId, datasetId, sheetId }))
    .sort({ updatedAt: -1, name: 1 })
    .limit(MAX_VIEWS_PER_SHEET);
  return { views: views.map(publicView) };
}

export async function createFilterView({ ownerId, datasetId, sheetId, name, filters, sort, columns }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const viewName = normalizeName(name);
  await assertUniqueName({ ownerId, datasetId, sheetId, name: viewName });

  const count = await FilterView.countDocuments(viewQuery({ ownerId, datasetId, sheetId }));
  if (count >= MAX_VIEWS_PER_SHEET) {
    throw Object.assign(new Error(`This worksheet already has ${MAX_VIEWS_PER_SHEET} saved views.`), { statusCode: 409 });
  }

  let view;
  try {
    view = await FilterView.create({
      ownerId,
      datasetId,
      sheetId,
      name: viewName,
      filters: sanitizeFilters(filters),
      sort: sanitizeSort(sort),
      columns: Array.isArray(columns) ? columns.map(String).slice(0, 200) : [],
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflictFromDuplicate(viewName);
    throw error;
  }
  return { view: publicView(view) };
}

export async function renameFilterView({ ownerId, datasetId, sheetId, viewId, name }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const viewName = normalizeName(name);
  const existing = await FilterView.findOne({ ...viewQuery({ ownerId, datasetId, sheetId }), _id: viewId });
  if (!existing) throw Object.assign(new Error('View not found.'), { statusCode: 404 });
  await assertUniqueName({ ownerId, datasetId, sheetId, name: viewName, excludeId: existing._id });
  existing.name = viewName;
  try {
    await existing.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflictFromDuplicate(viewName);
    throw error;
  }
  return { view: publicView(existing) };
}

export async function updateFilterView({ ownerId, datasetId, sheetId, viewId, name, filters, sort, columns }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const existing = await FilterView.findOne({ ...viewQuery({ ownerId, datasetId, sheetId }), _id: viewId });
  if (!existing) throw Object.assign(new Error('View not found.'), { statusCode: 404 });

  if (name !== undefined) {
    const viewName = normalizeName(name);
    if (viewName !== existing.name) {
      await assertUniqueName({ ownerId, datasetId, sheetId, name: viewName, excludeId: existing._id });
    }
    existing.name = viewName;
  }
  if (filters !== undefined) existing.filters = sanitizeFilters(filters);
  if (sort !== undefined) existing.sort = sanitizeSort(sort);
  if (columns !== undefined) existing.columns = Array.isArray(columns) ? columns.map(String).slice(0, 200) : [];
  try {
    await existing.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw conflictFromDuplicate(existing.name);
    throw error;
  }
  return { view: publicView(existing) };
}

export async function deleteFilterView({ ownerId, datasetId, sheetId, viewId }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const deleted = await FilterView.deleteOne({ ...viewQuery({ ownerId, datasetId, sheetId }), _id: viewId });
  if (!deleted.deletedCount) throw Object.assign(new Error('View not found.'), { statusCode: 404 });
  return { deleted: true, id: viewId };
}

/**
 * Applies a saved view. Returns the stored conditions unchanged so the grid can
 * render them; the query pipeline then re-evaluates them against the live data.
 */
export async function getFilterView({ ownerId, datasetId, sheetId, viewId }) {
  await getSheet({ ownerId, datasetId, sheetId });
  const existing = await FilterView.findOne({ ...viewQuery({ ownerId, datasetId, sheetId }), _id: viewId });
  if (!existing) throw Object.assign(new Error('View not found.'), { statusCode: 404 });
  return { view: publicView(existing) };
}
