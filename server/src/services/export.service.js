import { createReadStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  describeFilterSpec,
  isFilterSpecActive,
  normalizeColumnType,
  parseSortSpec,
  validateFilterSpecForDataset,
} from './filterEngine.js';
import {
  countFilteredRows,
  getRowsByIds,
  getWorksheetFormulaValues,
  loadQueryContext,
  queryDatasetRowsPage,
  streamDatasetRows,
} from './datasetQuery.service.js';
import { safeCsvFilename } from './csvExport.service.js';
import {
  writeCsvExport,
  writePdfExport,
  writeXlsxExport,
} from './exportWriters.js';
import {
  createExportJob,
  exportJobPublicView,
  getExportJob,
  getOwnedExportJob,
  updateExportJob,
} from './exportJob.store.js';

const EXPORT_DIR = path.join(tmpdir(), 'vozinsight-exports');
const MAX_VISIBLE_ROWS = 1000;

const FORMATS = {
  csv: { extension: 'csv', contentType: 'text/csv; charset=utf-8', write: writeCsvExport },
  xlsx: {
    extension: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    write: writeXlsxExport,
  },
  pdf: { extension: 'pdf', contentType: 'application/pdf', write: writePdfExport },
};

const SCOPES = ['filtered', 'selected', 'all', 'visible'];

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function safeExportFilename(name, extension) {
  const sanitized = String(name || 'vozinsight-export')
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90) || 'vozinsight-export';
  return `${sanitized}.${extension}`;
}

function scopeLabel(scope, filtered) {
  if (scope === 'all') return 'Complete dataset';
  if (scope === 'selected') return 'Selected records';
  if (scope === 'visible') return 'Current visible table';
  return filtered ? 'Filtered records' : 'Complete dataset';
}

export function normalizeExportOptions({ context, options = {} }) {
  const format = FORMATS[options.format] ? options.format : 'csv';
  const scope = SCOPES.includes(options.scope) ? options.scope : 'filtered';
  const dataset = context.dataset;
  const datasetColumns = Array.isArray(context.sheet?.columns) && context.sheet.columns.length > 0
    ? context.sheet.columns
    : dataset.columns;
  const requestedColumns = Array.isArray(options.columns) && options.columns.length > 0
    ? options.columns
    : datasetColumns;
  const invalid = requestedColumns.filter((column) => !datasetColumns.includes(column));
  if (invalid.length > 0) {
    throw requestError(`Export columns are not part of this dataset: ${invalid.join(', ')}.`);
  }
  const columns = [...new Set(requestedColumns)];
  const spec = validateFilterSpecForDataset(
    options.filters && Array.isArray(options.filters.conditions)
      ? options.filters
      : { logic: 'and', conditions: [] },
    context.columnTypes,
  );
  const sort = parseSortSpec(options.sort, datasetColumns);
  const search = typeof options.search === 'string' ? options.search.trim().slice(0, 300) : '';
  const rowIds = Array.isArray(options.rowIds) ? options.rowIds.filter((id) => typeof id === 'string') : [];
  if (scope === 'selected' && rowIds.length === 0) {
    throw requestError('Select at least one record to export.');
  }
  const page = Math.max(1, Number(options.page) || 1);
  const limit = Math.min(MAX_VISIBLE_ROWS, Math.max(1, Number(options.limit) || 20));
  return {
    format,
    scope,
    columns,
    spec,
    sort,
    search,
    rowIds,
    page,
    limit,
    legacy: Boolean(options.legacy),
    filtered: isFilterSpecActive(spec) || Boolean(search),
  };
}

/**
 * Formula results are a property of the worksheet, not of the export scope, so
 * they are calculated once and looked up by row id. A filtered export therefore
 * exports the same calculated value the grid shows, never the stale raw value.
 */
function formulaGuard({ plan, formulaCells, formulaWarning }) {
  if (plan.format !== 'csv' || formulaCells === 0 || !formulaWarning) return;
  throw requestError(
    'This worksheet is too large to calculate formula results for a CSV export. '
    + 'Export XLSX instead: the formulas are preserved and the spreadsheet application calculates them on open.',
  );
}

async function buildExportPlan({ context, plan }) {
  const dataset = context.dataset;
  const formulaInfo = await getWorksheetFormulaValues({ context });
  const formulaValues = formulaInfo.values;
  const formulaWarning = formulaInfo.skipped ? formulaInfo.reason : null;
  const formulaCells = formulaInfo.formulaCells;
  formulaGuard({ plan, formulaCells, formulaWarning });
  if (plan.scope === 'selected') {
    const rows = await getRowsByIds({ context, ids: plan.rowIds });
    return {
      total: rows.length,
      rows,
      filterSummary: [],
      scopeLabel: scopeLabel('selected', false),
      formulaValues,
      formulaCells,
      formulaWarning,
    };
  }
  if (plan.scope === 'visible') {
    const result = await queryDatasetRowsPage({
      context,
      spec: plan.spec,
      search: plan.search,
      sort: plan.sort,
      page: plan.page,
      limit: plan.limit,
    });
    return {
      total: result.rows.length,
      rows: result.rows,
      filterSummary: describeFilterSpec(plan.spec, context.columnTypes),
      scopeLabel: scopeLabel('visible', plan.filtered),
      formulaValues,
      formulaCells,
      formulaWarning,
    };
  }
  const effectiveSpec = plan.scope === 'all' ? { logic: 'and', conditions: [] } : plan.spec;
  const effectiveSort = plan.scope === 'all' ? [] : plan.sort;
  const effectiveSearch = plan.scope === 'all' ? '' : plan.search;
  const total = await countFilteredRows({ context, spec: effectiveSpec, search: effectiveSearch });
  const rows = streamDatasetRows({
    context,
    spec: effectiveSpec,
    search: effectiveSearch,
    sort: effectiveSort,
  });
  return {
    total,
    rows,
    filterSummary: describeFilterSpec(effectiveSpec, context.columnTypes),
    scopeLabel: scopeLabel(plan.scope, isFilterSpecActive(effectiveSpec) || Boolean(effectiveSearch)),
    formulaValues,
    formulaCells,
    formulaWarning,
  };
}

function exportFilename({ dataset, plan, generatedAt }) {
  const date = new Date(generatedAt).toISOString().slice(0, 10);
  const extension = FORMATS[plan.format].extension;
  if (plan.legacy) {
    return safeCsvFilename(dataset.originalFileName, dataset.name).replace(/\.csv$/i, `.${extension}`);
  }
  return safeExportFilename(`${dataset.name}-${plan.scope}-${date}`, extension);
}

export async function startDatasetExport({ ownerId, datasetId, options, sheetId = null }) {
  const context = await loadQueryContext({ ownerId, datasetId, sheetId });
  if (!context) return null;
  const plan = normalizeExportOptions({ context, options });
  const job = createExportJob({ ownerId, datasetId, sheetId, options: { ...plan, filters: plan.spec } });
  setImmediate(() => {
    runExportJob(job.id).catch((error) => {
      console.error('Export job crashed:', error.message);
      updateExportJob(job.id, {
        status: 'failed',
        error: 'The export could not be completed.',
      });
    });
  });
  return exportJobPublicView(job);
}

export async function runExportJob(jobId) {
  const job = getExportJob(jobId);
  if (!job) return null;
  if (job.status === 'completed' || job.status === 'failed') return job;
  updateExportJob(jobId, { status: 'processing' });
  let filePath = '';
  try {
    const context = await loadQueryContext({ ownerId: job.ownerId, datasetId: job.datasetId, sheetId: job.sheetId });
    if (!context) throw requestError('Dataset not found.', 404);
    const plan = normalizeExportOptions({ context, options: job.options });
    const generatedAt = new Date().toISOString();
    await mkdir(EXPORT_DIR, { recursive: true });
    const extension = FORMATS[plan.format].extension;
    filePath = path.join(EXPORT_DIR, `${job.id}.${extension}`);
    const exportPlan = await buildExportPlan({ context, plan });
    updateExportJob(jobId, {
      totalRows: exportPlan.total,
      processedRows: 0,
      progress: 0,
    });
    let lastProgress = -1;
    const onProgress = (processed) => {
      const progress = exportPlan.total > 0
        ? Math.min(99, Math.round((processed / exportPlan.total) * 100))
        : 0;
      if (progress !== lastProgress || processed % 500 === 0) {
        lastProgress = progress;
        updateExportJob(jobId, { processedRows: processed, progress });
      }
    };
    const meta = {
      datasetName: context.dataset.name,
      scopeLabel: exportPlan.scopeLabel,
      filterSummary: exportPlan.filterSummary,
      exportedRows: exportPlan.total,
      totalRows: context.sheet?.rowCount ?? context.dataset.rowCount,
      generatedAt,
      title: `${context.dataset.name} — ${exportPlan.scopeLabel}`,
      subject: `VozInsight ${exportPlan.scopeLabel.toLocaleLowerCase('en-US')} export`,
      // Worksheet presentation travels with the export so a workbook keeps the
      // merges, column widths and row heights the user set. A merge is only
      // written when every row it covers is present in this export.
      sheetLayout: {
        merges: context.sheet?.mergedRanges || [],
        columnWidths: context.sheet?.columnWidths || {},
        rowHeights: context.sheet?.rowHeights || {},
      },
    };
    await FORMATS[plan.format].write({
      filePath,
      columns: plan.columns,
      columnTypes: context.columnTypes,
      rows: exportPlan.rows,
      onProgress,
      meta,
      formulaValues: exportPlan.formulaValues,
      formulaWarning: exportPlan.formulaWarning,
    });
    const filename = exportFilename({ dataset: context.dataset, plan, generatedAt });
    updateExportJob(jobId, {
      status: 'completed',
      progress: 100,
      processedRows: exportPlan.total,
      filePath,
      filename,
      contentType: FORMATS[plan.format].contentType,
    });
  } catch (error) {
    if (filePath) rm(filePath, { force: true }).catch(() => {});
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    updateExportJob(jobId, {
      status: 'failed',
      error: statusCode >= 500 ? 'The export could not be completed.' : error.message,
      filePath: '',
    });
  }
  return getExportJob(jobId);
}

export async function getCompletedExportJob({ jobId, ownerId, datasetId }) {
  const job = getOwnedExportJob({ jobId, ownerId, datasetId });
  if (!job) return null;
  return job;
}

export async function streamExportJobToResponse({ job, response }) {
  if (job.status !== 'completed' || !job.filePath) {
    throw requestError('This export is not ready for download.', 409);
  }
  response.status(200).set({
    'Content-Type': job.contentType,
    'Content-Disposition': `attachment; filename="${job.filename}"; filename*=UTF-8''${encodeURIComponent(job.filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  try {
    await pipeline(createReadStream(job.filePath), response);
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      console.error('Export download failed:', error.message);
      return;
    }
    throw error;
  }
}

/**
 * Direct (non-job) export used by the existing `/export` endpoint. Writes to a
 * temporary file first so every format shares the same validated writer.
 */
export async function exportDatasetToResponse({ context, options, response }) {
  const plan = normalizeExportOptions({ context, options });
  const generatedAt = new Date().toISOString();
  await mkdir(EXPORT_DIR, { recursive: true });
  const extension = FORMATS[plan.format].extension;
  const filePath = path.join(EXPORT_DIR, `direct-${Date.now()}-${Math.random().toString(16).slice(2)}.${extension}`);
  try {
    const exportPlan = await buildExportPlan({ context, plan });
    const meta = {
      datasetName: context.dataset.name,
      scopeLabel: exportPlan.scopeLabel,
      filterSummary: exportPlan.filterSummary,
      exportedRows: exportPlan.total,
      totalRows: context.sheet?.rowCount ?? context.dataset.rowCount,
      generatedAt,
      title: `${context.dataset.name} — ${exportPlan.scopeLabel}`,
      subject: `VozInsight ${exportPlan.scopeLabel.toLocaleLowerCase('en-US')} export`,
      // Worksheet presentation travels with the export so a workbook keeps the
      // merges, column widths and row heights the user set. A merge is only
      // written when every row it covers is present in this export.
      sheetLayout: {
        merges: context.sheet?.mergedRanges || [],
        columnWidths: context.sheet?.columnWidths || {},
        rowHeights: context.sheet?.rowHeights || {},
      },
    };
    await FORMATS[plan.format].write({
      filePath,
      columns: plan.columns,
      columnTypes: context.columnTypes,
      rows: exportPlan.rows,
      meta,
      formulaValues: exportPlan.formulaValues,
      formulaWarning: exportPlan.formulaWarning,
    });
    const filename = exportFilename({ dataset: context.dataset, plan, generatedAt });
    response.status(200).set({
      'Content-Type': FORMATS[plan.format].contentType,
      'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(createReadStream(filePath), response);
    return { filename, total: exportPlan.total };
  } finally {
    rm(filePath, { force: true }).catch(() => {});
  }
}

export { normalizeColumnType };
