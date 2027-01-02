import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { readPositiveInteger } from './auth.routes.js';
import multer from 'multer';
import { askDatasetQuestion } from '../controllers/analysis.controller.js';
import { exportDataset } from '../controllers/export.controller.js';
import { exportAnalysisWorkbook } from '../controllers/reportExport.controller.js';
import {
  deleteOwnedDataset,
  getOwnedDataset,
  getOwnedDatasetRow,
  listColumnValues,
  listDatasetColumns,
  listWorkbookSheets,
  listDatasetRows,
  listOwnedDatasets,
  updateDatasetPreferences,
  uploadDataset,
} from '../controllers/dataset.controller.js';
import {
  createDatasetSheet,
  createSheetFilterView,
  deleteDatasetSheet,
  deleteSheetFilterView,
  duplicateDatasetSheet,
  getSheetFilterView,
  listDatasetSheets,
  listSheetFilterViews,
  renameDatasetSheet,
  renameSheetFilterView,
  updateDatasetSheetCells,
  updateDatasetSheetFormatting,
  getDatasetSheetConditionalFormatting,
  getDatasetSheetCharts,
  reorderDatasetSheets,
  getDatasetSheetTables,
  getDatasetSheetValidations,
  updateDatasetSheetCharts,
  updateDatasetSheetConditionalFormatting,
  updateDatasetSheetTables,
  updateDatasetSheetValidations,
  updateDatasetSheetLayout,
  updateDatasetSheetMerges,
  updateSheetFilterView,
} from '../controllers/sheet.controller.js';
import {
  createDatasetExport,
  deleteDatasetExportJob,
  downloadDatasetExportJob,
  getDatasetExportJob,
} from '../controllers/exportJob.controller.js';
import {
  getDatasetProfile,
  getDatasetQuality,
  rerunDatasetProfile,
} from '../controllers/profiling.controller.js';
import { getVisualIqDashboard } from '../controllers/visualiq.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireAllowedOrigin } from '../middleware/requireAllowedOrigin.js';
import { MAX_CSV_FILE_SIZE_BYTES } from '../utils/dataset.constants.js';
import path from 'node:path';

const router = Router();
const acceptedMimeTypes = new Set([
  'text/csv',
  'application/csv',
  'text/plain',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CSV_FILE_SIZE_BYTES,
    files: 1,
    fields: 2,
    parts: 3,
    fieldNameSize: 100,
    fieldSize: 1024,
  },
  fileFilter: (_request, file, callback) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const isCsv = extension === '.csv' && ['text/csv', 'application/csv', 'text/plain', 'application/octet-stream'].includes(file.mimetype.toLowerCase());
    const isXlsx = extension === '.xlsx' && ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'].includes(file.mimetype.toLowerCase());
    const isXls = extension === '.xls' && ['application/vnd.ms-excel', 'application/octet-stream'].includes(file.mimetype.toLowerCase());
    if (!acceptedMimeTypes.has(file.mimetype.toLowerCase()) || (!isCsv && !isXlsx && !isXls)) {
      const error = new Error('Only CSV, .xls, and .xlsx files with matching file types are supported.');
      error.statusCode = 415;
      callback(error);
      return;
    }
    callback(null, true);
  },
});

export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many dataset uploads. Please try again later.',
    });
  },
});

const workbookPreviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many workbook previews. Please try again later.',
    });
  },
});

/**
 * The analytical-question ceiling.
 *
 * Production keeps the original 30 per 15 minutes. The environment override
 * exists for the same reason `AUTH_LOGIN_RATE_LIMIT` does: the browser suite runs
 * every spec against one API from one IP, and the report page issues an `/ask`
 * call on load. Across 66 tests that budget is exhausted well before the suite
 * finishes, so later report assertions fail on a 429 rather than on what they
 * meant to check. The default is asserted by a test, so this cannot silently
 * drift into an unthrottled endpoint.
 */
export const DEFAULT_QUESTION_LIMIT = 30;
const questionRateLimit = readPositiveInteger('ANALYTICAL_QUESTION_RATE_LIMIT', DEFAULT_QUESTION_LIMIT);

const questionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: questionRateLimit,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many analytical questions. Please try again later.',
    });
  },
});

const exportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many dataset exports. Please try again later.',
    });
  },
});

router.post('/workbook-sheets', requireAllowedOrigin, requireAuth, workbookPreviewLimiter, upload.single('file'), listWorkbookSheets);
router.post('/', requireAllowedOrigin, requireAuth, uploadLimiter, upload.single('file'), uploadDataset);
router.get('/', requireAuth, listOwnedDatasets);
router.post('/:datasetId/ask', requireAllowedOrigin, requireAuth, questionLimiter, askDatasetQuestion);
router.get('/:datasetId/export', requireAuth, exportLimiter, exportDataset);
router.post('/:datasetId/exports', requireAllowedOrigin, requireAuth, exportLimiter, createDatasetExport);
router.get('/:datasetId/exports/:jobId', requireAuth, getDatasetExportJob);
router.get('/:datasetId/exports/:jobId/download', requireAuth, exportLimiter, downloadDatasetExportJob);
router.delete('/:datasetId/exports/:jobId', requireAllowedOrigin, requireAuth, deleteDatasetExportJob);
router.get('/:datasetId/sheets', requireAuth, listDatasetSheets);
router.get('/:datasetId/sheets/:sheetId/views', requireAuth, listSheetFilterViews);
router.post('/:datasetId/sheets/:sheetId/views', requireAllowedOrigin, requireAuth, createSheetFilterView);
router.get('/:datasetId/sheets/:sheetId/views/:viewId', requireAuth, getSheetFilterView);
router.patch('/:datasetId/sheets/:sheetId/views/:viewId', requireAllowedOrigin, requireAuth, updateSheetFilterView);
router.patch('/:datasetId/sheets/:sheetId/views/:viewId/rename', requireAllowedOrigin, requireAuth, renameSheetFilterView);
router.delete('/:datasetId/sheets/:sheetId/views/:viewId', requireAllowedOrigin, requireAuth, deleteSheetFilterView);
router.patch('/:datasetId/sheets/order', requireAllowedOrigin, requireAuth, reorderDatasetSheets);
router.post('/:datasetId/sheets', requireAllowedOrigin, requireAuth, createDatasetSheet);
router.patch('/:datasetId/sheets/:sheetId', requireAllowedOrigin, requireAuth, renameDatasetSheet);
router.post('/:datasetId/sheets/:sheetId/duplicate', requireAllowedOrigin, requireAuth, duplicateDatasetSheet);
router.patch('/:datasetId/sheets/:sheetId/layout', requireAllowedOrigin, requireAuth, updateDatasetSheetLayout);
router.put('/:datasetId/sheets/:sheetId/merges', requireAllowedOrigin, requireAuth, updateDatasetSheetMerges);
router.patch('/:datasetId/sheets/:sheetId/cells', requireAllowedOrigin, requireAuth, updateDatasetSheetCells);
router.patch('/:datasetId/sheets/:sheetId/formatting', requireAllowedOrigin, requireAuth, updateDatasetSheetFormatting);
router.get('/:datasetId/sheets/:sheetId/validations', requireAuth, getDatasetSheetValidations);
router.put('/:datasetId/sheets/:sheetId/validations', requireAllowedOrigin, requireAuth, updateDatasetSheetValidations);
router.get('/:datasetId/sheets/:sheetId/conditional-formatting', requireAuth, getDatasetSheetConditionalFormatting);
router.put('/:datasetId/sheets/:sheetId/conditional-formatting', requireAllowedOrigin, requireAuth, updateDatasetSheetConditionalFormatting);
router.get('/:datasetId/sheets/:sheetId/tables', requireAuth, getDatasetSheetTables);
router.put('/:datasetId/sheets/:sheetId/tables', requireAllowedOrigin, requireAuth, updateDatasetSheetTables);
router.get('/:datasetId/sheets/:sheetId/charts', requireAuth, getDatasetSheetCharts);
router.put('/:datasetId/sheets/:sheetId/charts', requireAllowedOrigin, requireAuth, updateDatasetSheetCharts);
router.delete('/:datasetId/sheets/:sheetId', requireAllowedOrigin, requireAuth, deleteDatasetSheet);
router.get('/:datasetId/columns', requireAuth, listDatasetColumns);
router.get('/:datasetId/columns/:column/values', requireAuth, listColumnValues);
router.get('/:datasetId/report.xlsx', requireAuth, exportLimiter, exportAnalysisWorkbook);
router.get('/:datasetId/profile', requireAuth, getDatasetProfile);
router.patch('/:datasetId/preferences', requireAllowedOrigin, requireAuth, updateDatasetPreferences);
router.get('/:datasetId/quality', requireAuth, getDatasetQuality);
router.get('/:datasetId/dashboard', requireAuth, getVisualIqDashboard);
router.post('/:datasetId/profile', requireAllowedOrigin, requireAuth, rerunDatasetProfile);
router.get('/:datasetId/search', requireAuth, listDatasetRows);
router.get('/:datasetId/rows/:rowId', requireAuth, getOwnedDatasetRow);
router.get('/:datasetId/rows', requireAuth, listDatasetRows);
router.get('/:datasetId', requireAuth, getOwnedDataset);
router.delete('/:datasetId', requireAllowedOrigin, requireAuth, deleteOwnedDataset);

export default router;
