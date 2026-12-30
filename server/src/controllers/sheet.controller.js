import { z } from 'zod';
import {
  createFilterView,
  deleteFilterView,
  getFilterView,
  listFilterViews,
  renameFilterView,
  updateFilterView,
} from '../services/filterView.service.js';
import {
  createSheet,
  deleteSheet,
  getSheetCharts,
  reorderSheets,
  getSheetConditionalFormatting,
  getSheetTables,
  getSheetValidations,
  updateSheetCharts,
  updateSheetConditionalFormatting,
  updateSheetTables,
  updateSheetValidations,
  duplicateSheet,
  listSheets,
  renameSheet,
  updateSheetCells,
  updateSheetFormatting,
  updateSheetLayout,
  updateSheetMerges,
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

/**
 * A cell write.
 *
 * `formula` and the three positional hints are part of the real payload: the
 * client always sends `formula` (empty when the cell holds a plain value), and
 * a paste sends the source position so relative references can be shifted. They
 * were missing here while the schema was `.strict()`, so every edit was rejected
 * with "Unrecognized key" and no cell could be saved from the browser.
 */
export const cellsSchema = z.object({
  updates: z.array(z.object({
    rowId: z.string().trim().min(1).max(50),
    column: z.string().trim().min(1).max(200),
    value: z.union([z.string().max(10000), z.number().finite(), z.boolean(), z.null()]),
    formula: z.string().max(8192).optional(),
    columnIndex: z.number().int().min(0).max(2000).optional(),
    sourceRowIndex: z.number().int().min(0).optional(),
    sourceColumnIndex: z.number().int().min(0).max(2000).optional(),
  }).strict()).min(1).max(2000),
}).strict();

/**
 * A cell formatting write.
 *
 * The style is validated again, more strictly, in `parseCellStyle` — the schema
 * here only guarantees the envelope is well formed, so the service owns the
 * meaning of every property and the two can never disagree.
 */
/**
 * One edge of a cell border.
 *
 * `null` means "remove this edge"; an object carries any subset of style, width
 * and colour. Unknown properties are rejected here as well as in
 * `parseCellStyle`, so a typo cannot be silently stored.
 */
const borderSideSchema = z.union([
  z.null(),
  z.object({
    style: z.string().max(16),
    width: z.number().finite(),
    color: z.string().max(64),
  }).partial().strict(),
]);

/** The four edges of a cell border, each optional. */
const bordersSchema = z.record(z.string(), borderSideSchema);

/**
 * One number format.
 *
 * The envelope only guarantees the shape — a small object of scalars. Whether a
 * category, currency, grouping mode, negative style, zero style, symbol position
 * or locale actually exists is `parseNumberFormat`'s decision, because that is
 * the module which also has to render the format and map it into a workbook. A
 * second list here would drift from the first.
 */
const numberFormatSchema = z.object({
  category: z.string().max(32),
  decimals: z.number().finite().optional(),
  grouping: z.string().max(16).optional(),
  negative: z.string().max(16).optional(),
  zero: z.string().max(16).optional(),
  position: z.string().max(16).optional(),
  currency: z.string().max(16).optional(),
  locale: z.string().max(32).optional(),
  pattern: z.string().max(120).optional(),
}).partial().strict();

/**
 * Payload schema for the data validation endpoints.
 *
 * The bounds here are deliberately coarse. The service sanitises each rule —
 * ranges, operators, list size, message length — and rejects anything the schema
 * let through, so a malformed rule can never be stored. What the schema adds is a
 * cheap first line of defence against a payload large enough to matter.
 */
/**
 * Payload schema for the conditional formatting endpoints.
 *
 * As with validation, the service does the real sanitising. The schema only
 * bounds the payload. Note that the style is passed through as a record and the
 * service decides which keys survive, so a rule cannot smuggle a layout property
 * in past the renderer.
 */
/**
 * Payload schema for the worksheet table endpoints.
 *
 * The service owns the real rules — name validity, uniqueness within the sheet,
 * overlap, and range bounds. The schema only bounds the payload size.
 */
/**
 * Payload schema for the worksheet chart endpoints.
 *
 * The service owns the real rules: the chart type, that the category and series
 * columns are inside the chart's own range, and that a series is not its own
 * category. The schema only bounds the payload.
 */
/**
 * Payload schema for the worksheet reorder endpoint.
 *
 * The service checks that the list is exactly the sheets that exist. The schema
 * only bounds its size and shape.
 */
export const reorderSheetsSchema = z.object({
  sheetIds: z.array(z.string().trim().min(1).max(50)).min(1).max(200),
});

export const chartsSchema = z.object({
  charts: z.array(z.object({
    id: z.string().trim().min(1).max(64),
    type: z.enum(['column', 'bar', 'line', 'pie', 'area', 'scatter']),
    title: z.string().max(120).optional(),
    startRow: z.number().int().min(0),
    endRow: z.number().int().min(0),
    startColumn: z.string().trim().min(1).max(200),
    endColumn: z.string().trim().min(1).max(200),
    categoryColumn: z.string().trim().min(1).max(200),
    valueColumns: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
    showLegend: z.boolean().optional(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
    anchorRow: z.number().int().min(0).optional(),
    anchorColumn: z.number().int().min(0).optional(),
  }).passthrough()).max(30),
});

export const tablesSchema = z.object({
  tables: z.array(z.object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(255),
    startRow: z.number().int().min(0),
    endRow: z.number().int().min(0),
    startColumn: z.string().trim().min(1).max(200),
    endColumn: z.string().trim().min(1).max(200),
    hasHeaders: z.boolean().optional(),
    style: z.string().max(32).optional(),
    showRowStripes: z.boolean().optional(),
    showColumnStripes: z.boolean().optional(),
    showFirstColumn: z.boolean().optional(),
    showLastColumn: z.boolean().optional(),
    autoFilter: z.boolean().optional(),
  }).passthrough()).max(50),
});

export const conditionalFormattingSchema = z.object({
  rules: z.array(z.object({
    id: z.string().trim().min(1).max(64),
    startRow: z.number().int().min(0),
    endRow: z.number().int().min(0),
    startColumn: z.string().trim().min(1).max(200),
    endColumn: z.string().trim().min(1).max(200),
    type: z.enum([
      'greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between',
      'duplicate', 'unique', 'textContains', 'textNotContains',
      'beginsWith', 'endsWith', 'blank', 'nonBlank',
    ]),
    domain: z.enum(['number', 'day', 'text']).optional(),
    value1: z.union([z.string().max(200), z.number().finite(), z.null()]).optional(),
    value2: z.union([z.string().max(200), z.number().finite(), z.null()]).optional(),
    priority: z.number().int().min(0).optional(),
    stopIfTrue: z.boolean().optional(),
    style: z.record(z.string(), z.union([z.string().max(64), z.boolean()])),
  }).passthrough()).max(200),
});

export const validationsSchema = z.object({
  rules: z.array(z.object({
    id: z.string().trim().min(1).max(64),
    startRow: z.number().int().min(0),
    endRow: z.number().int().min(0),
    startColumn: z.string().trim().min(1).max(200),
    endColumn: z.string().trim().min(1).max(200),
    type: z.enum(['any', 'whole', 'decimal', 'date', 'textLength', 'list']),
    operator: z.enum(['greaterThan', 'lessThan', 'equalTo', 'notEqualTo', 'between', 'notBetween']).optional(),
    value1: z.union([z.string().max(200), z.number().finite(), z.null()]).optional(),
    value2: z.union([z.string().max(200), z.number().finite(), z.null()]).optional(),
    listValues: z.array(z.union([z.string().max(200), z.number().finite()])).max(255).optional(),
    allowBlank: z.boolean().optional(),
    // Nullable because the service's own sanitizer produces `null` for an absent
    // message (`message || null`). Without `.nullable()` the boundary rejects what
    // the API itself returns, so a client that reads a rule and writes it back
    // unchanged gets a 400 — which is exactly what the browser suite found: every
    // validation dialog failed to close because `inputMessage: null` was refused.
    inputMessage: z.string().max(225).nullable().optional(),
    errorMessage: z.string().max(225).nullable().optional(),
    errorStyle: z.enum(['stop', 'warning', 'information']).optional(),
  }).passthrough()).max(200),
});

export const formattingSchema = z.object({
  updates: z.array(z.object({
    rowId: z.string().trim().min(1).max(50),
    column: z.string().trim().min(1).max(200),
    // A border is the one nested property, so the value union has to admit an
    // object of sides as well as the flat scalars. Without this the request is
    // rejected with a 400 before the service ever sees it — which is exactly
    // what happened when borders were added, and why the browser suite caught
    // it while the service-level tests did not.
    style: z.record(z.string(), z.union([
      z.string().max(64),
      z.number().finite(),
      z.boolean(),
      z.null(),
      bordersSchema,
      numberFormatSchema,
    ])),
  }).strict()).min(1).max(2000),
}).strict();

const viewFiltersSchema = z.object({
  logic: z.enum(['and', 'or']).optional(),
  conditions: z.array(z.object({
    column: z.string().trim().min(1).max(200),
    operator: z.string().trim().min(1).max(40),
    value: z.union([z.string().max(2000), z.number(), z.null()]).optional(),
    value2: z.union([z.string().max(2000), z.number(), z.null()]).optional(),
    values: z.array(z.union([z.string().max(500), z.number()])).max(5000).optional(),
    caseSensitive: z.boolean().optional(),
  }).strict()).max(50),
}).strict();

const viewSortSchema = z.array(z.object({
  column: z.string().trim().min(1).max(200),
  direction: z.enum(['asc', 'desc']),
}).strict()).max(10);

const createViewSchema = z.object({
  name: z.string().trim().min(1).max(100),
  filters: viewFiltersSchema.optional(),
  sort: viewSortSchema.optional(),
  columns: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
}).strict();

const updateViewSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  filters: viewFiltersSchema.optional(),
  sort: viewSortSchema.optional(),
  columns: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
}).strict();

const renameViewSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict();

export async function listSheetFilterViews(request, response) {
  const result = await listFilterViews({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function createSheetFilterView(request, response) {
  const parsed = createViewSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await createFilterView({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    name: parsed.data.name,
    filters: parsed.data.filters,
    sort: parsed.data.sort,
    columns: parsed.data.columns,
  });
  response.status(201).json({ success: true, ...result });
}

export async function getSheetFilterView(request, response) {
  const result = await getFilterView({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    viewId: request.params.viewId,
  });
  response.json({ success: true, ...result });
}

export async function renameSheetFilterView(request, response) {
  const parsed = renameViewSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await renameFilterView({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    viewId: request.params.viewId,
    name: parsed.data.name,
  });
  response.json({ success: true, ...result });
}

export async function updateSheetFilterView(request, response) {
  const parsed = updateViewSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateFilterView({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    viewId: request.params.viewId,
    name: parsed.data.name,
    filters: parsed.data.filters,
    sort: parsed.data.sort,
    columns: parsed.data.columns,
  });
  response.json({ success: true, ...result });
}

export async function deleteSheetFilterView(request, response) {
  const result = await deleteFilterView({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    viewId: request.params.viewId,
  });
  response.json({ success: true, ...result });
}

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

export async function reorderDatasetSheets(request, response) {
  const parsed = reorderSheetsSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await reorderSheets({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetIds: parsed.data.sheetIds,
  });
  response.json({ success: true, ...result });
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

/**
 * The merged-rectangle request.
 *
 * `ranges` is the complete list the worksheet should end up with, so merging and
 * unmerging are one operation. `confirm` is set only after the caller has shown
 * the user the `affected` cells a 409 response lists.
 */
const mergesSchema = z.object({
  ranges: z.array(z.object({
    startRow: z.number().int().min(0),
    endRow: z.number().int().min(0),
    startColumn: z.string().trim().min(1).max(200),
    endColumn: z.string().trim().min(1).max(200),
  }).strict()).max(500),
  confirm: z.boolean().optional(),
}).strict();

export async function updateDatasetSheetMerges(request, response) {
  const parsed = mergesSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetMerges({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    ranges: parsed.data.ranges,
    confirm: Boolean(parsed.data.confirm),
  });
  response.json({ success: true, ...result });
}

export async function getDatasetSheetConditionalFormatting(request, response) {
  const result = await getSheetConditionalFormatting({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function updateDatasetSheetConditionalFormatting(request, response) {
  const parsed = conditionalFormattingSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetConditionalFormatting({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    rules: parsed.data.rules,
  });
  response.json({ success: true, ...result });
}

export async function getDatasetSheetCharts(request, response) {
  const result = await getSheetCharts({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function updateDatasetSheetCharts(request, response) {
  const parsed = chartsSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetCharts({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    charts: parsed.data.charts,
  });
  response.json({ success: true, ...result });
}

export async function getDatasetSheetTables(request, response) {
  const result = await getSheetTables({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function updateDatasetSheetTables(request, response) {
  const parsed = tablesSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetTables({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    tables: parsed.data.tables,
  });
  response.json({ success: true, ...result });
}

export async function getDatasetSheetValidations(request, response) {
  const result = await getSheetValidations({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
  });
  response.json({ success: true, ...result });
}

export async function updateDatasetSheetValidations(request, response) {
  const parsed = validationsSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetValidations({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    rules: parsed.data.rules,
  });
  response.json({ success: true, ...result });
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

export async function updateDatasetSheetFormatting(request, response) {
  const parsed = formattingSchema.safeParse(request.body || {});
  if (!parsed.success) throw validationError(parsed.error);
  const result = await updateSheetFormatting({
    ownerId: request.authUserId,
    datasetId: request.params.datasetId,
    sheetId: request.params.sheetId,
    updates: parsed.data.updates,
  });
  response.json({ success: true, ...result });
}
