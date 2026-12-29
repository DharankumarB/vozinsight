import mongoose from 'mongoose';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import DatasetSheet from '../models/DatasetSheet.js';
import { MAX_CSV_ROWS } from '../utils/dataset.constants.js';
import { applyStylePatch, isEmptyStyle, parseCellStyle, sanitizeStoredStyle } from './cellFormat.js';
import {
  affectedCells,
  parseMergeRanges,
  sameMergeRange,
} from './cellMerge.js';
import { normalizeColumnType } from './filterEngine.js';
import {
  evaluateValidationRule,
  sanitizeValidationRules,
  validateCellWrites,
} from './dataValidation.js';
import { sanitizeConditionalRules } from './conditionalFormatting.js';
import { sanitizeCharts } from './worksheetChart.js';
import { sanitizeTables } from './spreadsheetTable.js';
import { shiftFormulaReferences } from './formulaEngine.js';

const MAX_SHEET_NAME = 31;
const INVALID_SHEET_NAME = /[\\/?*[\]:]/;
const DUPLICATE_BATCH_SIZE = 500;
const MAX_CELL_UPDATES = 2000;
const MAX_FORMAT_UPDATES = 2000;
// Mirrors MAX_FORMULA_LENGTH in formulaEngine.js; kept local to avoid a cycle.
const MAX_FORMULA_LENGTH = 8192;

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

const NUMERIC_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const BOOLEAN_PATTERN = /^(true|false)$/i;

/**
 * Coerces an edited cell value using the column's profiled type.
 *
 * The raw text is preserved unless the column is explicitly typed as `number`
 * or `boolean`. This keeps identifiers such as `001234`, `00045`,
 * `987654321012` and `1e5` intact instead of silently re-typing them, and it
 * keeps `TRUE` as text in a string column.
 */
export function normalizeCellValue(value, columnType = null) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value !== 'string') return String(value);
  if (value.trim() === '') return '';

  const type = normalizeColumnType(columnType);
  const trimmed = value.trim();
  if (type === 'number') {
    if (NUMERIC_PATTERN.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return numeric;
    }
    return value;
  }
  if (type === 'boolean') {
    if (BOOLEAN_PATTERN.test(trimmed)) return trimmed.toLocaleLowerCase('en-US') === 'true';
    return value;
  }
  // string, date, mixed and unprofiled columns keep the raw text.
  return value;
}

/** Resolves the profiled type of every column in a worksheet. */
async function loadColumnTypes(sheet) {
  const dataset = await Dataset.findOne({ _id: sheet.datasetId })
    .select('columnMetadata')
    .lean();
  const types = new Map();
  for (const metadata of dataset?.columnMetadata || []) {
    if (metadata && typeof metadata.name === 'string') {
      types.set(metadata.name, normalizeColumnType(metadata.type));
    }
  }
  return types;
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
    mergedRanges: Array.isArray(sheet.mergedRanges)
      ? sheet.mergedRanges.map((range) => ({
        startRow: Number(range.startRow),
        endRow: Number(range.endRow),
        startColumn: String(range.startColumn),
        endColumn: String(range.endColumn),
      }))
      : [],
    frozenRows: Number(sheet.frozenRows || 0),
    frozenColumns: Number(sheet.frozenColumns || 0),
    // Phase 3.7 worksheet metadata. Each is an optional array that defaults to
    // empty, so a worksheet created before this phase reads back with no rules,
    // no tables and no charts rather than failing.
    dataValidations: Array.isArray(sheet.dataValidations) ? sheet.dataValidations : [],
    conditionalFormatting: Array.isArray(sheet.conditionalFormatting) ? sheet.conditionalFormatting : [],
    tables: Array.isArray(sheet.tables) ? sheet.tables : [],
    charts: Array.isArray(sheet.charts) ? sheet.charts : [],
  };
}

export async function listSheets({ ownerId, datasetId }) {
  const dataset = await loadOwnedDataset(ownerId, datasetId);
  const defaultSheet = await ensureDefaultSheet({ ownerId, dataset });
  const sheets = await DatasetSheet.find({ datasetId: dataset._id, ownerId })
    .sort({ position: 1, _id: 1 })
    .lean();
  // Order by the persisted `position`, which is what worksheet reordering writes.
  //
  // This used to pin the default sheet to the front unconditionally. That was
  // harmless while nothing could change a position, but it made reordering
  // impossible to observe: a user could drag the second tab to the front and the
  // list would still return the default first, so the workbook would appear to
  // ignore them. The default sheet is still preferred when two sheets share a
  // position, which preserves the old behaviour for any dataset created before
  // reordering existed.
  const defaultId = String(defaultSheet._id);
  const ordered = [...sheets].sort((left, right) => {
    const leftPosition = Number(left.position);
    const rightPosition = Number(right.position);
    if (Number.isFinite(leftPosition) && Number.isFinite(rightPosition) && leftPosition !== rightPosition) {
      return leftPosition - rightPosition;
    }
    const leftIsDefault = String(left._id) === defaultId ? 0 : 1;
    const rightIsDefault = String(right._id) === defaultId ? 0 : 1;
    if (leftIsDefault !== rightIsDefault) return leftIsDefault - rightIsDefault;
    return String(left._id).localeCompare(String(right._id));
  });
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
    .select('rowData formulas')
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
        formulas: document.formulas || {},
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

/**
 * Reorders the worksheets of a dataset.
 *
 * The whole ordered list is sent rather than a single move, for the same reason
 * merges and validation rules are: the write is atomic, so a failed request
 * cannot leave the workbook in a half-reordered state where two sheets claim the
 * same position.
 *
 * The list must be exactly the sheets that exist — same ids, no more and no
 * fewer. Sending a subset would silently drop the others from the workbook's
 * ordering, and sending an unknown id would let a caller reorder sheets it does
 * not own. Both are refused.
 *
 * @returns {Promise<{sheets: object[]}>}
 */
export async function reorderSheets({ ownerId, datasetId, sheetIds = [] }) {
  const dataset = await loadOwnedDataset(ownerId, datasetId);
  await ensureDefaultSheet({ ownerId, dataset });

  if (!Array.isArray(sheetIds) || sheetIds.length === 0) {
    throw requestError('Provide the worksheets in their new order.');
  }

  const existing = await DatasetSheet.find({ datasetId: dataset._id, ownerId })
    .select('_id name position')
    .lean();

  const existingIds = new Set(existing.map((sheet) => String(sheet._id)));
  const requested = sheetIds.map((id) => String(id));

  if (new Set(requested).size !== requested.length) {
    throw requestError('A worksheet appears more than once in the new order.');
  }
  if (requested.length !== existingIds.size) {
    throw requestError('Provide every worksheet of this dataset, in order.');
  }
  for (const id of requested) {
    if (!existingIds.has(id)) {
      // Covers both an unknown id and an id belonging to another dataset.
      throw requestError('The new order includes a worksheet that is not in this dataset.');
    }
  }

  // One bulk write: either every position changes or none does.
  await DatasetSheet.bulkWrite(
    requested.map((id, index) => ({
      updateOne: {
        filter: { _id: id, datasetId: dataset._id, ownerId },
        update: { $set: { position: index } },
      },
    })),
  );

  const updated = await DatasetSheet.find({ datasetId: dataset._id, ownerId })
    .sort({ position: 1, _id: 1 })
    .lean();
  return { sheets: updated.map(sheetPublicView) };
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

/**
 * Replaces the worksheet's merged rectangles.
 *
 * The caller sends the complete list it wants to end up with, so merging and
 * unmerging are the same operation and an undo is just the previous list. That
 * keeps this endpoint idempotent: applying it twice changes nothing.
 *
 * Nothing is ever deleted. The cells a merge covers keep their values and their
 * formulas; the merge only hides them, and unmerging shows them again. What the
 * merge *will* hide is reported as `affected`, and the request is refused with a
 * 409 until the caller confirms it — so the editor can show the user which
 * values a merge is about to stop displaying before anything is written.
 *
 * @param {object} options
 * @param {object} options.ranges full replacement list
 * @param {boolean} [options.confirm] set once the user has seen `affected`
 * @returns {Promise<{ sheet: object, affected: Array<object> }>}
 */
export async function updateSheetMerges({ ownerId, datasetId, sheetId, ranges = [], confirm = false }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const existing = Array.isArray(sheet.mergedRanges) ? sheet.mergedRanges : [];
  const parsed = parseMergeRanges(ranges, {
    columns: sheet.columns || [],
    rowCount: Number(sheet.rowCount || 0),
  });

  // Only ranges the user is adding for the first time can hide something new.
  // Re-sending a range that is already merged would otherwise re-prompt on every
  // save, including the save that unmerges a different range.
  const added = parsed.filter((range) => !existing.some((current) => sameMergeRange(current, range)));
  let affected = [];
  if (added.length > 0) {
    const rowIndexes = [...new Set(added.flatMap((range) => {
      const rows = [];
      for (let row = range.startRow; row <= range.endRow; row += 1) rows.push(row);
      return rows;
    }))];
    const documents = await DatasetRow.find({
      datasetId: sheet.datasetId,
      rowIndex: { $in: rowIndexes },
      ...sheetFilterFor(sheet),
    })
      .select('rowIndex rowData formulas')
      .lean();
    const rowsByIndex = new Map(documents.map((document) => [Number(document.rowIndex), document]));
    for (const range of added) {
      affected.push(...affectedCells(range, {
        columns: sheet.columns || [],
        rowCount: Number(sheet.rowCount || 0),
      }, rowsByIndex));
    }
  }

  if (affected.length > 0 && !confirm) {
    const error = requestError(
      `Merging would hide ${affected.length} ${affected.length === 1 ? 'cell' : 'cells'} that hold data. Confirm to continue; nothing is deleted.`,
      409,
    );
    // The error handler serialises `details`, so the editor receives the exact
    // cells a merge would hide and can show them before retrying with confirm.
    error.details = { conflict: true, affected };
    throw error;
  }

  await DatasetSheet.updateOne(
    { _id: sheet._id },
    { $set: { mergedRanges: parsed.map((range) => ({ ...range })) } },
  );
  const updated = await getSheet({ ownerId, datasetId, sheetId });
  return { sheet: sheetPublicView(updated), affected };
}

/**
 * Replaces the worksheet's data validation rules.
 *
 * The whole list is sent rather than a single rule, which keeps the write atomic
 * and makes delete trivial: a rule absent from the list is removed. Every rule is
 * sanitised before it is stored, so an invalid rule can never reach the database
 * and a later write cannot fail because of a rule that was accepted earlier.
 *
 * @returns {Promise<{rules: object[], existingViolations: object[]}>}
 */
/**
 * Replaces the worksheet's conditional formatting rules.
 *
 * As with validation, the whole list is sent so the write is atomic and delete
 * is simply absence. Every rule is sanitised first, so a rule that refers to a
 * column which no longer exists, or carries a style property the renderer does
 * not understand, can never be stored.
 */
export async function updateSheetConditionalFormatting({ ownerId, datasetId, sheetId, rules = [] }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const clean = sanitizeConditionalRules(rules, sheet.columns || []);
  await DatasetSheet.updateOne(
    { _id: sheet._id, ownerId, datasetId },
    { $set: { conditionalFormatting: clean } },
  );
  return { rules: clean };
}

/**
 * Reads the worksheet's conditional formatting rules.
 */
export async function getSheetConditionalFormatting({ ownerId, datasetId, sheetId }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  return { rules: sanitizeConditionalRules(sheet.conditionalFormatting || [], sheet.columns || []) };
}

/**
 * Replaces the worksheet's table definitions.
 *
 * A table is a name for a region, so replacing the list replaces the definitions
 * and touches no cell. Deleting a table is simply omitting it: the values it
 * covered stay exactly where they were.
 *
 * @returns {Promise<{tables: object[]}>}
 */
export async function updateSheetTables({ ownerId, datasetId, sheetId, tables = [] }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const clean = sanitizeTables(tables, sheet.columns || []);
  await DatasetSheet.updateOne(
    { _id: sheet._id, ownerId, datasetId },
    { $set: { tables: clean } },
  );
  return { tables: clean };
}

/**
 * Reads the worksheet's table definitions.
 */
export async function getSheetTables({ ownerId, datasetId, sheetId }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  return { tables: sanitizeTables(sheet.tables || [], sheet.columns || []) };
}

/**
 * Replaces the worksheet's chart definitions.
 *
 * A chart stores a definition — which range, which series, what title — and no
 * data. Replacing the list therefore touches no cell, and deleting a chart
 * deletes the definition and never the values it read.
 */
export async function updateSheetCharts({ ownerId, datasetId, sheetId, charts = [] }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const clean = sanitizeCharts(charts, sheet.columns || []);
  await DatasetSheet.updateOne(
    { _id: sheet._id, ownerId, datasetId },
    { $set: { charts: clean } },
  );
  return { charts: clean };
}

/**
 * Reads the worksheet's chart definitions.
 */
export async function getSheetCharts({ ownerId, datasetId, sheetId }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  return { charts: sanitizeCharts(sheet.charts || [], sheet.columns || []) };
}

export async function updateSheetValidations({ ownerId, datasetId, sheetId, rules = [] }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const columns = sheet.columns || [];
  const clean = sanitizeValidationRules(rules, columns);

  // Adding a rule must not corrupt data that is already stored, and it must not
  // silently ignore it either. Report how many existing values break a newly
  // added rule so the caller can surface it, instead of pretending the rule
  // retroactively applies to values written before it existed.
  const existingIds = new Set((sheet.dataValidations || []).map((rule) => rule?.id));
  const added = clean.filter((rule) => !existingIds.has(rule.id));
  const existingViolations = [];
  if (added.length > 0) {
    const rowIndexes = [...new Set(added.flatMap((rule) => {
      const indexes = [];
      for (let index = rule.startRow; index <= rule.endRow; index += 1) indexes.push(index);
      return indexes;
    }))].slice(0, 5000);
    const documents = await DatasetRow.find({
      datasetId: sheet.datasetId,
      rowIndex: { $in: rowIndexes },
      ...sheetFilterFor(sheet),
    })
      .select('rowIndex rowData')
      .lean();
    for (const rule of added) {
      let count = 0;
      const samples = [];
      for (const document of documents) {
        if (document.rowIndex < rule.startRow || document.rowIndex > rule.endRow) continue;
        const result = evaluateValidationRule(rule, document.rowData ? document.rowData[rule.startColumn] : null);
        if (result.valid) continue;
        count += 1;
        if (samples.length < 5) samples.push({ rowIndex: document.rowIndex, value: document.rowData[rule.startColumn] });
      }
      if (count > 0) existingViolations.push({ ruleId: rule.id, count, samples });
    }
  }

  await DatasetSheet.updateOne(
    { _id: sheet._id, ownerId, datasetId },
    { $set: { dataValidations: clean } },
  );
  return { rules: clean, existingViolations };
}

/**
 * Reads the worksheet's data validation rules.
 */
export async function getSheetValidations({ ownerId, datasetId, sheetId }) {
  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  return { rules: sanitizeValidationRules(sheet.dataValidations || [], sheet.columns || []) };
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
    .select('_id rowIndex rowData formulas')
    .lean();
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  const columnTypes = await loadColumnTypes(sheet);
  const operations = [];
  const rejected = [];

  // Data validation is enforced here, on the server, and not only in the client.
  // A request that skips the UI is rejected exactly as one that used it. The
  // gate runs before any write is built, so a violating cell cannot be partially
  // applied: `validateCellWrites` returns only the writes that passed.
  let rules = [];
  try {
    rules = sanitizeValidationRules(sheet.dataValidations || [], sheet.columns || []);
  } catch (error) {
    // A stored rule that no longer validates is a data-integrity problem, not a
    // user error. Report it rather than silently validating against nothing.
    throw requestError(`This worksheet has an invalid validation rule: ${error.message}`);
  }

  const pending = [];
  for (const update of updates) {
    if (!mongoose.isValidObjectId(update?.rowId) || !byId.has(String(update.rowId))) {
      rejected.push({ rowId: update?.rowId || null, reason: 'Row not found in this sheet.' });
      continue;
    }
    if (!allowed.has(update.column)) {
      rejected.push({ rowId: update.rowId, column: update.column, reason: 'Column is not part of this sheet.' });
      continue;
    }
    pending.push({
      update,
      rowIndex: byId.get(String(update.rowId)).rowIndex,
    });
  }

  const gate = validateCellWrites({
    rules,
    columns: sheet.columns || [],
    writes: pending.map((entry) => ({
      column: entry.update.column,
      rowIndex: entry.rowIndex,
      value: entry.update.value,
    })),
  });
  const allowedRowIndexes = new Set(gate.accepted.map((write) => `${write.column}:${write.rowIndex}`));

  for (const entry of pending) {
    const { update, rowIndex } = entry;
    if (!allowedRowIndexes.has(`${update.column}:${rowIndex}`)) {
      const violation = gate.violations.find(
        (item) => item.column === update.column && item.rowIndex === rowIndex,
      );
      rejected.push({
        rowId: update.rowId,
        column: update.column,
        reason: violation ? violation.message : 'The value does not meet the validation rule.',
        code: 'VALIDATION_FAILED',
        ruleId: violation ? violation.ruleId : null,
      });
      continue;
    }
    const targetRow = byId.get(String(update.rowId));
    if (!mongoose.isValidObjectId(update?.rowId) || !byId.has(String(update.rowId))) {
      rejected.push({ rowId: update?.rowId || null, reason: 'Row not found in this sheet.' });
      continue;
    }
    if (!allowed.has(update.column)) {
      rejected.push({ rowId: update.rowId, column: update.column, reason: 'Column is not part of this sheet.' });
      continue;
    }
    // A formula is stored separately from the raw value, so the uploaded value
    // is never overwritten by a calculated result. Clearing the formula removes
    // it from the map instead of leaving a bare "=" behind.
    let rawFormula = typeof update.formula === 'string' ? update.formula.trim() : '';
    if (rawFormula.length > MAX_FORMULA_LENGTH) {
      rejected.push({ rowId: update.rowId, column: update.column, reason: `Formula is too long (max ${MAX_FORMULA_LENGTH} characters).` });
      continue;
    }
    // A formula pasted from elsewhere keeps its relative references only if they
    // are shifted by the move, exactly as a spreadsheet does.
    if (rawFormula !== '' && rawFormula !== '=' && Number.isFinite(update.sourceRowIndex) && Number.isFinite(update.sourceColumnIndex) && Number.isFinite(update.columnIndex)) {
      const rowDelta = targetRow.rowIndex - Number(update.sourceRowIndex);
      const colDelta = Number(update.columnIndex) - Number(update.sourceColumnIndex);
      if (rowDelta !== 0 || colDelta !== 0) {
        rawFormula = shiftFormulaReferences(rawFormula, { rowDelta, colDelta });
      }
    }
    const set = {
      [`rowData.${update.column}`]: normalizeCellValue(update.value, columnTypes.get(update.column) || null),
    };
    const mongoUpdate = { $set: set };
    if (rawFormula !== '' && rawFormula !== '=') {
      set[`formulas.${update.column}`] = rawFormula.startsWith('=') ? rawFormula : `=${rawFormula}`;
    } else {
      mongoUpdate.$unset = { [`formulas.${update.column}`]: '' };
    }
    operations.push({
      updateOne: {
        filter: { _id: update.rowId, datasetId: sheet.datasetId, ...sheetFilterFor(sheet) },
        update: mongoUpdate,
      },
    });
  }
  if (operations.length === 0) {
    const error = requestError(rejected[0]?.reason || 'No valid cell updates were provided.');
    error.details = rejected;
    throw error;
  }
  await DatasetRow.bulkWrite(operations);

  // Invalidate the cached profile so Data Health Score and column statistics
  // are recomputed lazily on the next read instead of serving stale numbers.
  await Dataset.updateOne(
    { _id: sheet.datasetId },
    { $inc: { dataVersion: 1 }, $set: { profileStale: true } },
  );

  // The response must be scoped to the caller's own dataset and worksheet.
  // Reading by row id alone would let a caller pass another user's row ids and
  // receive that user's data back.
  const ownedRows = await DatasetRow.find({
    _id: { $in: rowIds },
    datasetId: sheet.datasetId,
    ...sheetFilterFor(sheet),
  })
    .select('_id rowIndex rowData formulas')
    .lean();

  return {
    updated: operations.length,
    rejected,
    rows: ownedRows.map((document) => ({
      id: String(document._id),
      rowIndex: document.rowIndex,
      rowData: document.rowData || {},
      formulas: document.formulas || {},
    })),
  };
}

/**
 * Applies cell formatting to one or more cells.
 *
 * Formatting is stored on the row beside `rowData` and `formulas`, never inside
 * them, so this function can never overwrite an imported value or a formula.
 *
 * Two deliberate properties:
 *
 *   - **No data invalidation.** A style change is not a data change, so neither
 *     `dataVersion` nor `profileStale` is touched. That keeps the formula cache
 *     and the profile warm, and it means formatting a cell cannot trigger a
 *     recalculation.
 *   - **One write per touched row.** Every changed cell in a row is folded into
 *     a single document write, so formatting a large range never rewrites the
 *     whole dataset and never issues one write per cell.
 *
 * Ownership is enforced by `getSheet`, which scopes the worksheet to the caller
 * and 404s for a worksheet they do not own; the row query repeats the dataset
 * and worksheet scope, so a caller cannot pass another user's row ids.
 */
export async function updateSheetFormatting({ ownerId, datasetId, sheetId, updates = [] }) {
  if (!Array.isArray(updates) || updates.length === 0) throw requestError('No formatting updates were provided.');
  if (updates.length > MAX_FORMAT_UPDATES) {
    throw requestError(`At most ${MAX_FORMAT_UPDATES} cells can be formatted at once.`);
  }

  const sheet = await getSheet({ ownerId, datasetId, sheetId });
  const allowed = new Set(sheet.columns || []);
  const rowIds = [...new Set(updates.map((update) => update?.rowId).filter((id) => mongoose.isValidObjectId(id)))];
  if (rowIds.length === 0) throw requestError('Select at least one valid row.');

  const rows = await DatasetRow.find({
    _id: { $in: rowIds },
    datasetId: sheet.datasetId,
    ...sheetFilterFor(sheet),
  })
    .select('_id rowIndex formatting')
    .lean();
  const byId = new Map(rows.map((row) => [String(row._id), row]));

  // Group the requested styles per row before writing anything, so one document
  // write carries every changed cell in that row.
  const perRow = new Map();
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
    let parsed;
    try {
      parsed = parseCellStyle(update.style);
    } catch (error) {
      rejected.push({ rowId: update.rowId, column: update.column, reason: error.message });
      continue;
    }
    if (!perRow.has(String(update.rowId))) perRow.set(String(update.rowId), []);
    perRow.get(String(update.rowId)).push({ column: update.column, parsed });
  }

  const operations = [];
  for (const [rowId, changes] of perRow.entries()) {
    const document = byId.get(rowId);
    // One write per row, but each changed cell is its own field path, so two
    // concurrent requests that format different cells of the same row both
    // survive. Writing the whole formatting map instead would let the later
    // write silently discard the earlier one.
    const set = {};
    const unset = {};
    for (const { column, parsed } of changes) {
      const merged = applyStylePatch(document.formatting?.[column], parsed);
      const path = `formatting.${column}`;
      if (isEmptyStyle(merged)) unset[path] = '';
      else set[path] = merged;
    }
    const update = {};
    if (Object.keys(set).length > 0) update.$set = set;
    if (Object.keys(unset).length > 0) update.$unset = unset;
    operations.push({
      updateOne: {
        filter: { _id: rowId, datasetId: sheet.datasetId, ...sheetFilterFor(sheet) },
        update,
      },
    });
  }

  if (operations.length === 0) {
    const error = requestError(rejected[0]?.reason || 'No valid formatting updates were provided.');
    error.details = rejected;
    throw error;
  }

  await DatasetRow.bulkWrite(operations);

  // Scoped to the caller's own dataset and worksheet, exactly like the write.
  const ownedRows = await DatasetRow.find({
    _id: { $in: [...perRow.keys()] },
    datasetId: sheet.datasetId,
    ...sheetFilterFor(sheet),
  })
    .select('_id rowIndex formatting')
    .lean();

  return {
    // Documents written (one per touched row) and cells changed. They differ for
    // a range: formatting 2000 cells across 200 rows is 200 writes.
    updated: operations.length,
    cells: [...perRow.values()].reduce((sum, changes) => sum + changes.length, 0),
    rejected,
    rows: ownedRows.map((document) => ({
      id: String(document._id),
      rowIndex: document.rowIndex,
      formatting: Object.fromEntries(
        Object.entries(document.formatting || {}).map(([column, style]) => [column, sanitizeStoredStyle(style)]),
      ),
    })),
  };
}

export { defaultSheetFilter, sheetFilterFor };
