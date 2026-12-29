import mongoose from 'mongoose';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import DatasetSheet from '../models/DatasetSheet.js';
import {
  MAX_FORMULA_ROWS,
  calculateWorksheetFormulas,
  collectReferencedColumns,
  formulaCacheKey,
  getCachedWorksheetFormulas,
  setCachedWorksheetFormulas,
  toFormulaValuePayload,
} from './formulaCalculator.js';
import {
  evaluateConditionalFormatting,
  sanitizeConditionalRules,
} from './conditionalFormatting.js';
import {
  ADVANCED_NUMERIC_OPERATORS,
  DATE_PRESET_OPERATORS,
  createFilterPredicate,
  createRefComparator,
  createSearchPredicate,
  isFilterSpecActive,
  normalizeColumnType,
  resolveAdvancedConditions,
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

function defaultSheetFilter() {
  return { $or: [{ sheetId: { $exists: false } }, { sheetId: null }] };
}

function sheetFilterFor(sheet) {
  return (!sheet || sheet.isDefault) ? defaultSheetFilter() : { sheetId: sheet._id };
}

/**
 * Loads the owned dataset (and optional worksheet) and resolves the column
 * types used by every filter, sort, and export path. Returns null when the
 * dataset or worksheet is not owned by the user.
 */
export async function loadQueryContext({ ownerId, datasetId, sheetId = null }) {
  if (!mongoose.isValidObjectId(datasetId)) return null;
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount columnMetadata profilingSummary healthScore scoreBreakdown insights relationships status profiledAt createdAt dateFormat dataVersion')
    .lean();
  if (!dataset) return null;

  let sheet = null;
  if (sheetId) {
    if (!mongoose.isValidObjectId(sheetId)) return null;
    sheet = await DatasetSheet.findOne({ _id: sheetId, datasetId: dataset._id, ownerId }).lean();
    if (!sheet) return null;
  }
  // When no sheet id is supplied the caller gets a synthetic default sheet, which
  // is how the rows endpoint has always behaved. That synthetic sheet carries no
  // worksheet metadata, so conditional formatting would silently not apply to any
  // caller that omitted the id — the browser passes one, but a direct API client
  // would not, and the sheet would look broken for a reason that has nothing to do
  // with the data.
  //
  // The default sheet's rule arrays are loaded and attached to the context WITHOUT
  // reassigning `sheet`, because `sheetFilterFor(sheet)` decides which rows are
  // returned and changing that would risk the sorting, filtering and pagination
  // this phase must not break.
  let defaultSheetMetadata = null;
  if (!sheet) {
    defaultSheetMetadata = await DatasetSheet.findOne({ datasetId: dataset._id, ownerId, isDefault: true })
      .select('conditionalFormatting')
      .lean();
  }

  const sheetFilter = sheetFilterFor(sheet);
  const columns = Array.isArray(sheet?.columns) && sheet.columns.length > 0 ? sheet.columns : dataset.columns;
  const columnDataset = { ...dataset, columns };
  let sampleRows = [];
  if (!Array.isArray(dataset.columnMetadata) || dataset.columnMetadata.length === 0) {
    const samples = await DatasetRow.find({ datasetId: dataset._id, ...sheetFilter })
      .select('rowData')
      .limit(200)
      .lean();
    sampleRows = samples.map((document) => document.rowData || {});
  }
  return {
    dataset,
    sheet: sheet || {
      _id: null,
      name: 'Sheet1',
      isDefault: true,
      columns,
      rowCount: dataset.rowCount,
      columnWidths: {},
      rowHeights: {},
      hiddenColumns: [],
      hiddenRows: [],
      frozenRows: 1,
      frozenColumns: 0,
      // Carried from the real default sheet so the overlay can be computed.
      conditionalFormatting: defaultSheetMetadata?.conditionalFormatting || [],
    },
    sheetFilter,
    columnTypes: resolveColumnTypes(columnDataset, sampleRows),
    // Explicit per-dataset date preference. `auto` leaves ambiguous dates
    // unparsed rather than guessing.
    dayFirst: dataset.dateFormat === 'day-first',
  };
}

/**
 * Resolves the Mongo filter that scopes a query to one worksheet. Returns null
 * when the worksheet is not owned by the user or is malformed. Callers that
 * already hold a query context should use `context.sheetFilter` instead.
 */
export async function resolveSheetFilter({ ownerId, datasetId, sheetId = null }) {
  if (!sheetId) return defaultSheetFilter();
  if (!mongoose.isValidObjectId(sheetId)) return null;
  const sheet = await DatasetSheet.findOne({ _id: sheetId, datasetId, ownerId })
    .select('isDefault')
    .lean();
  if (!sheet) return null;
  return sheetFilterFor(sheet);
}

function rowCursor(context) {
  return DatasetRow.find({ datasetId: context.dataset._id, ...context.sheetFilter })
    .select('rowIndex rowData formulas formatting')
    .sort({ rowIndex: 1, _id: 1 })
    .lean()
    .cursor({ batchSize: 500 });
}

/** Rows are held in memory only while a dataset-relative threshold is resolved. */
const MAX_THRESHOLD_ROWS = 200000;

function specNeedsResolution(spec) {
  const conditions = spec?.conditions || [];
  return conditions.some((condition) => ADVANCED_NUMERIC_OPERATORS.includes(condition.operator)
    || DATE_PRESET_OPERATORS.includes(condition.operator));
}

/**
 * Resolves dataset-relative conditions (Top N, above/below average, relative
 * date presets) against every row that matches the rest of the spec.
 *
 * This is what makes "Top 10" mean the top ten of the whole matching dataset
 * rather than the top ten of the page the browser happens to have loaded.
 */
async function resolveSpecForContext({ context, spec }) {
  if (!specNeedsResolution(spec)) return spec;
  const baseSpec = {
    logic: spec.logic,
    conditions: (spec.conditions || []).filter((condition) => !ADVANCED_NUMERIC_OPERATORS.includes(condition.operator)
      && !DATE_PRESET_OPERATORS.includes(condition.operator)),
  };
  const predicate = createFilterPredicate({ columnTypes: context.columnTypes, spec: baseSpec, dayFirst: context.dayFirst });
  const searchPredicate = createSearchPredicate(context.sheet.columns, '');

  const rows = [];
  const cursor = rowCursor(context);
  try {
    for await (const document of cursor) {
      if (rows.length >= MAX_THRESHOLD_ROWS) {
        throw requestError(`Too many rows to calculate this filter: the worksheet matches more than ${MAX_THRESHOLD_ROWS.toLocaleString()} records.`);
      }
      const row = document.rowData || {};
      if (!searchPredicate(row) || !predicate(row)) continue;
      rows.push(row);
    }
  } finally {
    await cursor.close();
  }

  return resolveAdvancedConditions({ spec, columnTypes: context.columnTypes, rows });
}

async function collectRowRefs({ context, spec, search = '', sort = [] }) {
  spec = await resolveSpecForContext({ context, spec });
  const predicate = createFilterPredicate({ columnTypes: context.columnTypes, spec, dayFirst: context.dayFirst });
  const searchPredicate = createSearchPredicate(context.sheet.columns, search);
  const sortColumns = [...new Set(sort.map((entry) => entry.column))];
  const refs = [];
  const cursor = rowCursor(context);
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
  refs.sort(createRefComparator({ columnTypes: context.columnTypes, sort, dayFirst: context.dayFirst }));
  return refs;
}

async function fetchRowsByIds(ids) {
  if (ids.length === 0) return new Map();
  const documents = await DatasetRow.find({ _id: { $in: ids } })
    .select('rowIndex rowData formulas formatting')
    .lean();
  return new Map(documents.map((document) => [document._id.toString(), document]));
}

/**
 * Full-range value counts for the range-wide conditional rules.
 *
 * Duplicate and unique are properties of a range, so a page-only count would call
 * a value unique when its twin sits on the next page. The counts are cached by
 * `dataVersion`, which every cell write increments, so paging back and forth does
 * not re-read the worksheet while an edit does invalidate the cache.
 */
const conditionalCountCache = new Map();
const MAX_CONDITIONAL_COUNT_CACHE = 20;

function conditionalCountKey(context) {
  return `${context.dataset._id}:${context.sheet._id}:${context.dataset.dataVersion ?? 0}`;
}

async function loadConditionalCountRows({ context, rangeRules }) {
  if (rangeRules.length === 0) return null;
  const key = conditionalCountKey(context);
  if (conditionalCountCache.has(key)) return conditionalCountCache.get(key);

  // Only the columns a range rule actually spans are projected, so a wide
  // worksheet does not load every column for this.
  const sheetColumns = context.sheet.columns || [];
  const touched = new Set();
  for (const rule of rangeRules) {
    const from = Math.min(sheetColumns.indexOf(rule.startColumn), sheetColumns.indexOf(rule.endColumn));
    const to = Math.max(sheetColumns.indexOf(rule.startColumn), sheetColumns.indexOf(rule.endColumn));
    if (from === -1 || to === -1) continue;
    for (let index = from; index <= to; index += 1) touched.add(sheetColumns[index]);
  }
  if (touched.size === 0) return null;

  const documents = await DatasetRow.find({ datasetId: context.dataset._id, ...context.sheetFilter })
    .select(`rowIndex ${[...touched].join(' ')}`)
    .lean();
  if (conditionalCountCache.size >= MAX_CONDITIONAL_COUNT_CACHE) {
    conditionalCountCache.delete(conditionalCountCache.keys().next().value);
  }
  conditionalCountCache.set(key, documents);
  return documents;
}

/**
 * Computes the conditional formatting overlay for a page of rows.
 *
 * Returns null when the worksheet has no rules, so the common case costs nothing.
 * A rule that no longer sanitises — a stored rule whose column was renamed, say —
 * is skipped rather than allowed to break the read: presentation must never take
 * the worksheet down.
 *
 * @returns {Promise<Map<string,object>|null>} keyed `"rowIndex:column"`
 */
export async function computeConditionalOverlay({ context, documents }) {
  const stored = context.sheet?.conditionalFormatting;
  if (!Array.isArray(stored) || stored.length === 0) return null;

  let rules;
  try {
    rules = sanitizeConditionalRules(stored, context.sheet.columns || []);
  } catch {
    return null;
  }
  if (rules.length === 0) return null;

  const rangeRules = rules.filter((rule) => rule.type === 'duplicate' || rule.type === 'unique');
  const countRows = await loadConditionalCountRows({ context, rangeRules });
  return evaluateConditionalFormatting({
    rules,
    columns: context.sheet.columns || [],
    rows: documents,
    countRows,
  });
}

/**
 * Converts the overlay for one row into the `{column: style}` shape the client
 * already uses for permanent formatting.
 */
function conditionalStyleFor(document, overlay) {
  if (!overlay || overlay.size === 0) return {};
  const style = {};
  for (const [key, value] of overlay) {
    const separator = key.indexOf(':');
    if (separator === -1) continue;
    const rowIndex = Number(key.slice(0, separator));
    if (rowIndex !== document.rowIndex) continue;
    style[key.slice(separator + 1)] = value;
  }
  return style;
}

function toRowPayload(document, datasetId, overlay = null) {
  return {
    id: document._id.toString(),
    datasetId: datasetId.toString(),
    sheetId: document.sheetId ? String(document.sheetId) : null,
    rowIndex: document.rowIndex,
    rowData: document.rowData || {},
    formulas: document.formulas || {},
    // Cell formatting is presentation and travels with the row so the grid and
    // the XLSX writer can render it. CSV never looks at it.
    //
    // This is the PERMANENT style the user applied, and it is never merged with
    // the conditional overlay. The two are separate concepts and the client
    // layers them, so a computed style can never be mistaken for a stored one.
    formatting: document.formatting || {},
    // Computed on read from the worksheet's conditional rules. Always empty when
    // there are no rules, so the field is safe to ignore.
    conditionalFormatting: conditionalStyleFor(document, overlay),
  };
}

export async function countFilteredRows({ context, spec, search = '' }) {
  if (!isFilterSpecActive(spec) && !search) {
    return DatasetRow.countDocuments({ datasetId: context.dataset._id, ...context.sheetFilter });
  }
  const refs = await collectRowRefs({ context, spec, search, sort: [] });
  return refs.length;
}

/**
 * Computes formula results for a worksheet.
 *
 * Formulas are evaluated against the whole worksheet rather than the current
 * page, so a formula may reference rows the browser has not loaded yet. The scan
 * is skipped entirely when the worksheet holds no formulas, and when the
 * worksheet is larger than MAX_FORMULA_ROWS the caller receives `skipped: true`
 * with a reason instead of a partial answer that would look authoritative.
 */
/**
 * Streams a worksheet's rows in batches. Reading through a cursor keeps peak
 * memory bounded no matter how large the worksheet is.
 */
async function readWorksheetRows({ context, projection }) {
  const documents = [];
  const cursor = DatasetRow.find({
    datasetId: context.dataset._id,
    ...context.sheetFilter,
  })
    .select(projection)
    .sort({ rowIndex: 1, _id: 1 })
    .lean()
    .cursor({ batchSize: 500 });
  try {
    for await (const document of cursor) documents.push(document);
  } finally {
    await cursor.close();
  }
  return documents;
}

export async function getWorksheetFormulaValues({ context }) {
  const empty = { values: {}, skipped: false, reason: null, formulaCells: 0 };
  const rowCount = Number(context.sheet?.rowCount ?? context.dataset?.rowCount ?? 0);

  // Reuse the previous calculation while the worksheet is unchanged.
  const cacheKey = formulaCacheKey({
    datasetId: context.dataset._id,
    sheetId: context.sheet?._id,
    dataVersion: context.dataset.dataVersion,
  });
  const cached = getCachedWorksheetFormulas(cacheKey);
  if (cached) return cached;

  if (rowCount > MAX_FORMULA_ROWS) {
    return {
      ...empty,
      skipped: true,
      reason: `This worksheet has ${rowCount.toLocaleString()} rows; formulas are evaluated on read only up to ${MAX_FORMULA_ROWS.toLocaleString()} rows.`,
    };
  }

  const hasFormulas = await DatasetRow.exists({
    datasetId: context.dataset._id,
    ...context.sheetFilter,
    formulas: { $exists: true, $ne: {} },
  });
  if (!hasFormulas) return empty;

  // Read the worksheet in batches rather than one large document array, so a big
  // worksheet does not spike memory.
  const worksheetColumns = context.sheet.columns || [];

  // First pass: only the formulas, which are small. This tells us which columns
  // any formula actually reads.
  const formulaDocs = await readWorksheetRows({ context, projection: 'rowIndex formulas' });
  const referenced = collectReferencedColumns({ columns: worksheetColumns, rows: formulaDocs });

  let projection = 'rowIndex rowData formulas';
  if (referenced && referenced.size > 0 && referenced.size < worksheetColumns.length) {
    const paths = ['rowIndex', 'formulas'];
    for (const columnIndex of referenced) {
      paths.push(`rowData.${worksheetColumns[columnIndex]}`);
    }
    projection = paths.join(' ');
  }

  const documents = await readWorksheetRows({ context, projection });

  const { results, skipped, reason, formulaCells } = calculateWorksheetFormulas({
    columns: context.sheet.columns || [],
    rows: documents,
  });

  const rowsById = new Map(documents.map((document) => [document.rowIndex, String(document._id)]));
  const payload = {
    values: toFormulaValuePayload(results, rowsById),
    skipped,
    reason,
    formulaCells,
  };
  setCachedWorksheetFormulas(cacheKey, payload);
  return payload;
}

export async function queryDatasetRowsPage({ context, spec, search = '', sort = [], page = 1, limit = 20 }) {
  const dataset = context.dataset;
  const hasConditions = isFilterSpecActive(spec) || Boolean(search);
  const offset = (page - 1) * limit;

  if (!hasConditions && sort.length === 0) {
    const [documents, total] = await Promise.all([
      DatasetRow.find({ datasetId: dataset._id, ...context.sheetFilter })
        // `formulas` is part of the row payload: the browser keeps the stored
        // formula beside the raw value so it can show the formula badge and the
        // calculated result. Leaving it out of this projection made the payload
        // default it to {}, so the unfiltered path silently dropped every
        // formula after a recalculation while the filtered path kept it.
        .select('rowIndex rowData formulas formatting')
        .sort({ rowIndex: 1, _id: 1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      DatasetRow.countDocuments({ datasetId: dataset._id, ...context.sheetFilter }),
    ]);
    // Computed after the page is fetched, and only when the worksheet has rules.
    const conditionalOverlay = await computeConditionalOverlay({ context, documents });
    return {
      rows: documents.map((document) => toRowPayload(document, dataset._id, conditionalOverlay)),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        datasetTotal: context.sheet.rowCount ?? dataset.rowCount,
        search: search || '',
        columnsSearched: context.sheet.columns,
        filtered: false,
        sort,
      },
    };
  }

  const refs = await collectRowRefs({ context, spec, search, sort });
  const pageRefs = refs.slice(offset, offset + limit);
  const documents = await fetchRowsByIds(pageRefs.map((reference) => reference.id));
  const pageDocuments = pageRefs
    .map((reference) => documents.get(reference.id))
    .filter(Boolean);
  // Rules are addressed by the immutable rowIndex and by column name, so they
  // follow the data through a sort or a filter rather than being left behind on
  // a row position. This is why the overlay is computed here, per page.
  const conditionalOverlay = await computeConditionalOverlay({ context, documents: pageDocuments });
  const rows = pageDocuments
    .map((document) => toRowPayload(document, dataset._id, conditionalOverlay));
  return {
    rows,
    pagination: {
      page,
      limit,
      total: refs.length,
      pages: Math.ceil(refs.length / limit),
      datasetTotal: context.sheet.rowCount ?? dataset.rowCount,
      search: search || '',
      columnsSearched: context.sheet.columns,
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
  spec = await resolveSpecForContext({ context, spec });
  const predicate = createFilterPredicate({ columnTypes: context.columnTypes, spec, dayFirst: context.dayFirst });
  const searchPredicate = createSearchPredicate(context.sheet.columns, search);

  if (sort.length === 0) {
    const cursor = rowCursor(context);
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
    ...context.sheetFilter,
  })
    .select('rowIndex rowData formulas formatting')
    .sort({ rowIndex: 1, _id: 1 })
    .lean();
  return documents.map((document) => {
    const rowData = columns
      ? Object.fromEntries(columns.map((column) => [column, document.rowData?.[column]]))
      : document.rowData || {};
    return {
      id: document._id.toString(),
      datasetId: context.dataset._id.toString(),
      sheetId: document.sheetId ? String(document.sheetId) : null,
      rowIndex: document.rowIndex,
      rowData,
      formulas: document.formulas || {},
      formatting: document.formatting || {},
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
  if (!context.sheet.columns.includes(column)) {
    throw requestError(`Column "${column}" is not part of this worksheet.`);
  }
  const type = normalizeColumnType(context.columnTypes.get(column) || 'string');
  const withoutColumn = spec && Array.isArray(spec.conditions)
    ? { logic: spec.logic, conditions: spec.conditions.filter((condition) => condition.column !== column) }
    : { logic: 'and', conditions: [] };
  const resolved = await resolveSpecForContext({ context, spec: withoutColumn });
  const predicate = createFilterPredicate({
    columnTypes: context.columnTypes,
    spec: resolved,
    dayFirst: context.dayFirst,
  });
  const counts = new Map();
  let truncatedValues = false;
  let blankCount = 0;
  const cursor = rowCursor(context);
  try {
    for await (const document of cursor) {
      const row = document.rowData || {};
      if (!predicate(row)) continue;
      const value = row[column];
      if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
        // Blanks are counted separately rather than listed: a real value could
        // legitimately be the text "(Blanks)", so they must not share a namespace.
        blankCount += 1;
        continue;
      }
      const key = valueForDisplay(value, type, { dayFirst: context.dayFirst });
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
    blankCount,
    hasMore: safeOffset + safeLimit < entries.length,
  };
}

export function getColumnMetadata(context) {
  const metadataByName = new Map(
    (context.dataset.columnMetadata || []).map((column) => [column.name, column]),
  );
  return context.sheet.columns.map((name) => {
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
