import mongoose from 'mongoose';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import DatasetSheet from '../models/DatasetSheet.js';
import { MAX_CSV_ROWS } from '../utils/dataset.constants.js';

const MAX_SHEET_NAME = 31;
const INVALID_SHEET_NAME = /[\\/?*[\]:]/;
const DUPLICATE_BATCH_SIZE = 500;
const MAX_CELL_UPDATES = 2000;

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function normalizeSheetName(value) {
  const name = String(value ?? '').trim();
  if (!name) throw requestError('Enter a sheet name.');
  if (name.length > MAX_SHEET_NAME) {
    throw requestError(`Sheet names may contain at most ${MAX_SHEET_NAME} characters.`);
  }
  if (INVALID_SHEET_NAME.test(name)) {
    throw requestError('Sheet names cannot contain \\ / ? * [ ] : characters.');
  }
  if (name.toLocaleLowerCase('en-US') === 'history') {
    throw requestError('"History" is a reserved sheet name.');
  }
  return name;
}

function sameName(left, right) {
  return String(left).toLocaleLowerCase('en-US') === String(right).toLocaleLowerCase('en-US');
}

function defaultSheetFilter() {
  return { $or: [{ sheetId: { $exists: false } }, { sheetId: null }] };
}

function sheetFilterFor(sheet) {
  return (!sheet || sheet.isDefault) ? defaultSheetFilter() : { sheetId: sheet._id };
}

export function normalizeCellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return '';
    if (/^(true|false)$/i.test(trimmed)) return trimmed.toLocaleLowerCase('en-US') === 'true';
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return numeric;
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

async function loadOwnedDataset(ownerId, datasetId) {
  if (!mongoose.isValidObjectId(datasetId)) throw requestError('Dataset not found.', 404);
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount ownerId')
    .lean();
  if (!dataset) throw requestError('Dataset not found.', 404);
  return dataset;
}

export async function ensureDefaultSheet({ ownerId, dataset }) {
  let sheet = await DatasetSheet.findOne({ datasetId: dataset._id, isDefault: true }).lean();
  if (!sheet) {
    try {
      sheet = await DatasetSheet.create({
        datasetId: dataset._id,
        ownerId,
        name: 'Sheet1',
        position: 0,
        columns: dataset.columns,
        rowCount: dataset.rowCount,
        isDefault: true,
        frozenRows: 1,
      });
      sheet = sheet.toObject();
    } catch (error) {
      if (error?.code === 11000) {
        sheet = await DatasetSheet.findOne({ datasetId: dataset._id, isDefault: true }).lean();
      } else {
        throw error;
      }
    }
  }
  if (sheet && sheet.rowCount !== dataset.rowCount) {
    await DatasetSheet.updateOne({ _id: sheet._id }, { $set: { rowCount: dataset.rowCount } });
    sheet.rowCount = dataset.rowCount;
  }
  return sheet;
}

export function sheetPublicView(sheet) {
  return {
    id: String(sheet._id),
    name: sheet.name,
    position: sheet.position,
    columns: Array.isArray(sheet.columns) ? sheet.columns : [],
    rowCount: Number(sheet.rowCount || 0),
    isDefault: Boolean(sheet.isDefault),
    columnWidths: sheet.columnWidths || {},
    rowHeights: sheet.rowHeights || {},
    hiddenColumns: Array.isArray(sheet.hiddenColumns) ? sheet.hiddenColumns : [],
    hiddenRows: Array.isArray(sheet.hiddenRows) ? sheet.hiddenRows : [],
    frozenRows: Number(sheet.frozenRows || 0),
    frozenColumns: Number(sheet.frozenColumns || 0),
  };
}

export async function listSheets({ ownerId, datasetId }) {
  const dataset = await loadOwnedDataset(ownerId, datasetId);
  const defaultSheet = await ensureDefaultSheet({ ownerId, dataset });
  const sheets = await DatasetSheet.find({ datasetId: dataset._id, ownerId })
    .sort({ position: 1, _id: 1 })
    .lean();
  const ordered = [defaultSheet, ...sheets.filter((sheet) => String(sheet._id) !== String(defaultSheet._id))];
  return { dataset: { id: String(dataset._id), name: dataset.name, columns: dataset.columns, rowCount: dataset.rowCount }, sheets: ordered.map(sheetPublicView) };
}

export async function getSheet({ ownerId, datasetId, sheetId }) {
  if (!mongoose.isValidObjectId(sheetId)) throw requestError('Sheet not found.', 404);
  const sheet = await DatasetSheet.findOne({ _id: sheetId, datasetId, ownerId }).lean();
  if (!sheet) throw requestError('Sheet not found.', 404);
  return sheet;
}

async function assertUniqueName({ datasetId, name, excludeId = null }) {
  const sheets = await DatasetSheet.find({ datasetId }).select('_id name').lean();
  const duplicate = sheets.find((sheet) => sameName(sheet.name, name) && String(sheet._id) !== String(excludeId));
  if (duplicate) throw requestError(`A sheet named "${name}" already exists.`);
}

export async function createSheet({ ownerId, datasetId, name, columns = null }) {
  const dataset = await loadOwnedDataset(ownerId, datasetId);
  await ensureDefaultSheet({ ownerId, dataset });
  const sheetName = normalizeSheetName(name);
  await assertUniqueName({ datasetId: dataset._id, name: sheetName });
  const last = await DatasetSheet.findOne({ datasetId: dataset._id }).sort({ position: -1 }).lean();
  const sheetColumns = Array.isArray(columns) && columns.length > 0
    ? columns.map((column) => String(column))
    : dataset.columns;
  const created = await DatasetSheet.create({
    datasetId: dataset._id,
    ownerId,
    name: sheetName,
    position: (last?.position ?? 0) + 1,
    columns: sheetColumns,
    rowCount: 0,
    isDefault: false,
    frozenRows: 1,
  });
  return sheetPublicView(created.toObject());
}

export async function renameSheet({ ownerId, datasetId, sheetId, name }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const sheetName = normalizeSheetName(name);
  await assertUniqueName({ datasetId: datasetId, name: sheetName, excludeId: sheet._id });
  await DatasetSheet.updateOne({ _id: sheet._id }, { $set: { name: sheetName } });
  return sheetPublicView({ ...sheet, name: sheetName });
}

export async function duplicateSheet({ ownerId, datasetId, sheetId }) {
  const dataset = await loadOwnedDataset(ownerId, datasetId);
  await ensureDefaultSheet({ ownerId, dataset });
  const source = await getSheet({ ownerId, datasetId, sheetId });
  let copyName = `${source.name} copy`;
  let suffix = 2;
  const existing = await DatasetSheet.find({ datasetId: dataset._id }).select('name').lean();
  while (existing.some((sheet) => sameName(sheet.name, copyName))) {
    copyName = `${source.name} copy ${suffix}`;
    suffix += 1;
    if (suffix > 99) throw requestError('Could not find an available copy name.');
  }
  const last = await DatasetSheet.findOne({ datasetId: dataset._id }).sort({ position: -1 }).lean();
  const target = await DatasetSheet.create({
    datasetId: dataset._id,
    ownerId,
    name: normalizeSheetName(copyName),
    position: (last?.position ?? 0) + 1,
    columns: source.columns,
    rowCount: 0,
    isDefault: false,
    columnWidths: source.columnWidths || {},
    rowHeights: source.rowHeights || {},
    hiddenColumns: source.hiddenColumns || [],
    hiddenRows: source.hiddenRows || [],
    frozenRows: source.frozenRows ?? 1,
    frozenColumns: source.frozenColumns ?? 0,
  });
  const filter = { datasetId: dataset._id, ...sheetFilterFor(source) };
  const cursor = DatasetRow.find(filter)
    .select('rowData')
    .sort({ rowIndex: 1, _id: 1 })
    .lean()
    .cursor({ batchSize: DUPLICATE_BATCH_SIZE });
  let index = 0;
  let batch = [];
  let copied = 0;
  try {
    for await (const document of cursor) {
      if (index >= MAX_CSV_ROWS) break;
      batch.push({
        datasetId: dataset._id,
        sheetId: target._id,
        rowIndex: index,
        rowData: document.rowData || {},
      });
      index += 1;
      if (batch.length >= DUPLICATE_BATCH_SIZE) {
        await DatasetRow.insertMany(batch, { ordered: false });
        copied += batch.length;
        batch = [];
      }
    }
  } finally {
    await cursor.close();
  }
  if (batch.length > 0) {
    await DatasetRow.insertMany(batch, { ordered: false });
    copied += batch.length;
  }
  await DatasetSheet.updateOne({ _id: target._id }, { $set: { rowCount: copied } });
  return sheetPublicView({ ...target.toObject(), rowCount: copied });
}

export async function deleteSheet({ ownerId, datasetId, sheetId }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  if (sheet.isDefault) throw requestError('The default sheet cannot be deleted.', 400);
  await DatasetRow.deleteMany({ datasetId: sheet.datasetId, sheetId: sheet._id });
  await DatasetSheet.deleteOne({ _id: sheet._id });
  return { deleted: true, id: String(sheet._id) };
}

export async function updateSheetLayout({ ownerId, datasetId, sheetId, layout = {} }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const patch = {};
  if (Array.isArray(layout.hiddenRows)) {
    patch.hiddenRows = [...new Set(layout.hiddenRows.map(Number).filter((value) => Number.isInteger(value) && value >= 0))].sort((a, b) => a - b);
  }
  if (Array.isArray(layout.hiddenColumns)) {
    const allowed = new Set(sheet.columns || []);
    patch.hiddenColumns = [...new Set(layout.hiddenColumns.map(String).filter((column) => allowed.has(column)))];
  }
  if (layout.columnWidths && typeof layout.columnWidths === 'object') {
    const widths = {};
    for (const [column, width] of Object.entries(layout.columnWidths)) {
      if (!(sheet.columns || []).includes(column)) continue;
      const numeric = Number(width);
      if (Number.isFinite(numeric)) widths[column] = Math.min(600, Math.max(40, Math.round(numeric)));
    }
    patch.columnWidths = widths;
  }
  if (layout.rowHeights && typeof layout.rowHeights === 'object') {
    const heights = {};
    for (const [rowIndex, height] of Object.entries(layout.rowHeights)) {
      const numeric = Number(height);
      const index = Number(rowIndex);
      if (Number.isFinite(numeric) && Number.isInteger(index) && index >= 0) {
        heights[index] = Math.min(200, Math.max(16, Math.round(numeric)));
      }
    }
    patch.rowHeights = heights;
  }
  if (layout.frozenRows !== undefined) {
    patch.frozenRows = Math.min(1000, Math.max(0, Number(layout.frozenRows) || 0));
  }
  if (layout.frozenColumns !== undefined) {
    patch.frozenColumns = Math.min(200, Math.max(0, Number(layout.frozenColumns) || 0));
  }
  if (Object.keys(patch).length === 0) throw requestError('No layout changes were provided.');
  await DatasetSheet.updateOne({ _id: sheet._id }, { $set: patch });
  const updated = await getSheet({ ownerId, datasetId, sheetId });
  return sheetPublicView(updated);
}

export async function updateSheetCells({ ownerId, datasetId, sheetId, updates = [] }) {
  if (!Array.isArray(updates) || updates.length === 0) throw requestError('No cell updates were provided.');
  if (updates.length > MAX_CELL_UPDATES) throw requestError(`At most ${MAX_CELL_UPDATES} cells can be updated at once.`);
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const allowed = new Set(sheet.columns || []);
  const rowIds = [...new Set(updates.map((update) => update?.rowId).filter((id) => mongoose.isValidObjectId(id)))];
  if (rowIds.length === 0) throw requestError('Select at least one valid row.');
  const rows = await DatasetRow.find({
    _id: { $in: rowIds },
    datasetId: sheet.datasetId,
    ...sheetFilterFor(sheet),
  })
    .select('_id rowIndex rowData')
    .lean();
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  const operations = [];
  const rejected = [];
  for (const update of updates) {
    if (!mongoose.isValidObjectId(update?.rowId) || !byId.has(String(update.rowId))) {
      rejected.push({ rowId: update?.rowId || null, reason: 'Row not found in this sheet.' });
      continue;
    }
    if (!allowed.has(update.column)) {
      rejected.push({ rowId: update.rowId, column: update.column, reason: 'Column is not part of this sheet.' });
      continue;
    }
    operations.push({
      updateOne: {
        filter: { _id: update.rowId, datasetId: sheet.datasetId, ...sheetFilterFor(sheet) },
        update: { $set: { [`rowData.${update.column}`]: normalizeCellValue(update.value) } },
      },
    });
  }
  if (operations.length === 0) {
    const error = requestError(rejected[0]?.reason || 'No valid cell updates were provided.');
    error.details = rejected;
    throw error;
  }
  await DatasetRow.bulkWrite(operations);
  return {
    updated: operations.length,
    rejected,
    rows: await DatasetRow.find({ _id: { $in: rowIds } }).select('rowIndex rowData').lean()
      .then((documents) => documents.map((document) => ({
        id: String(document._id),
        rowIndex: document.rowIndex,
        rowData: document.rowData || {},
      }))),
  };
}

export { defaultSheetFilter, sheetFilterFor };
