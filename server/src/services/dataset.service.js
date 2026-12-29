import path from 'node:path';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import XLSX from '@e965/xlsx';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import DatasetSheet from '../models/DatasetSheet.js';
import FilterView from '../models/FilterView.js';
import {
  CSV_INSERT_BATCH_SIZE,
  MAX_CSV_COLUMNS,
  MAX_CSV_ROWS,
} from '../utils/dataset.constants.js';
import { profileStoredDataset } from './profiling.persistence.service.js';
import { excelSerialToUtcDate } from '../utils/date.js';
import { xlsxToNumberFormat } from './numberFormat.js';

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getCsvText(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw requestError('A CSV file is required.');
  }
  if (file.size === 0 || file.buffer.length === 0) {
    throw requestError('The uploaded file is empty.');
  }
  const isZipFile = file.buffer[0] === 0x50 && file.buffer[1] === 0x4b;
  const isOleFile = file.buffer.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if (isZipFile || isOleFile) throw requestError('The file contents do not match a CSV file.', 415);
  if (file.buffer.includes(0)) {
    throw requestError('The file does not contain valid CSV text.');
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file.buffer).replace(/^\uFEFF/, '');
  } catch {
    throw requestError('The CSV file must use UTF-8 text encoding.');
  }
}

function isEmptyRow(row) {
  return !Array.isArray(row) || row.every((value) => value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === ''));
}

function headerName(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return String(value.text ?? '');
  return String(value).trim();
}

function uniqueColumns(header, width) {
  const reservedOriginals = new Set(header.map(headerName).filter(Boolean)
    .map((column) => column.toLocaleLowerCase('en-US')));
  const used = new Set();
  return Array.from({ length: width }, (_, index) => {
    const original = headerName(header[index]);
    const base = original || `Column ${index + 1}`;
    let name = base;
    let suffix = 2;
    while (used.has(name.toLocaleLowerCase('en-US'))
      || (!original && reservedOriginals.has(name.toLocaleLowerCase('en-US')))
      || (name !== base && reservedOriginals.has(name.toLocaleLowerCase('en-US')))) {
      name = `${base} (${suffix})`;
      suffix += 1;
    }
    used.add(name.toLocaleLowerCase('en-US'));
    return name;
  });
}

function normalizeRows(parsedRows, parsedFormats = null) {
  if (!Array.isArray(parsedRows) || parsedRows.length === 0 || !Array.isArray(parsedRows[0])) {
    throw requestError('The file must include a header row.');
  }
  const firstNonEmptyRow = parsedRows.findIndex((row) => !isEmptyRow(row));
  const firstFollowingRow = parsedRows.slice(1).find((row) => !isEmptyRow(row));
  const blankHeaderRow = isEmptyRow(parsedRows[0])
    && Boolean(firstFollowingRow)
    && (parsedRows[0].length > 1 || firstFollowingRow.length === 1);
  if (firstNonEmptyRow < 0 && !blankHeaderRow) {
    throw requestError('The file does not contain a recognizable header row.');
  }
  let headerRowIndex = blankHeaderRow ? 0 : firstNonEmptyRow;
  const firstRowValues = parsedRows[headerRowIndex];
  const firstRowNonEmptyCount = firstRowValues.filter((value) => headerName(value)).length;
  if (firstRowNonEmptyCount === 1) {
    const possibleHeader = parsedRows.findIndex((row, index) => index > firstNonEmptyRow
      && index <= firstNonEmptyRow + 5
      && !isEmptyRow(row)
      && new Set(row.map(headerName).filter(Boolean).map((value) => value.toLocaleLowerCase('en-US'))).size >= 2);
    const candidateValues = possibleHeader >= 0
      ? parsedRows[possibleHeader].map(headerName).filter(Boolean)
      : [];
    const headerHasDataLikeValues = candidateValues.some((value) =>
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
      || /^(true|false)$/i.test(value)
      || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(value));
    const followingRowsContainTypedData = possibleHeader >= 0
      && parsedRows.slice(possibleHeader + 1).some((row) => row.some((value) =>
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(headerName(value))
        || /^(true|false)$/i.test(headerName(value))
        || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(headerName(value))));
    if (possibleHeader >= 0 && !headerHasDataLikeValues && followingRowsContainTypedData) {
      headerRowIndex = possibleHeader;
    }
  }
  const header = parsedRows[headerRowIndex];
  // The surviving row indexes are tracked rather than the rows themselves, so a
  // parallel number-format matrix can be cut along exactly the same lines. A
  // header row and a blank row are dropped from both together, which is what
  // keeps a format attached to the row it was read from.
  const dataRowIndexes = parsedRows
    .map((_row, index) => index)
    .filter((index) => index > headerRowIndex && !isEmptyRow(parsedRows[index]));
  const dataRows = dataRowIndexes.map((index) => parsedRows[index]);
  const width = dataRows.reduce((current, row) => Math.max(current, row.length), header.length);
  const columns = uniqueColumns(header, width);
  if (columns.length > MAX_CSV_COLUMNS) {
    throw requestError(`Files may contain at most ${MAX_CSV_COLUMNS} columns.`, 413);
  }
  if (dataRows.length === 0) throw requestError('The file must contain at least one data row.');
  if (dataRows.length > MAX_CSV_ROWS) throw requestError(`Files may contain at most ${MAX_CSV_ROWS} data rows.`, 413);
  const rows = dataRows.map((row) => Array.from(
    { length: columns.length },
    (_, index) => row[index] === undefined || row[index] === null ? '' : row[index],
  ));
  // `null` means the source carries no formatting at all — a CSV, or a workbook
  // whose every cell is General. It is not the same as a matrix of nulls, and
  // the difference is what lets `createDataset` skip the work entirely.
  let formats = Array.isArray(parsedFormats)
    ? dataRowIndexes.map((index) => {
      const line = parsedFormats[index];
      return Array.from(
        { length: columns.length },
        (_, columnIndex) => {
          const entry = line ? line[columnIndex] : null;
          return entry && typeof entry === 'object' ? entry : null;
        },
      );
    })
    : null;
  // A workbook whose every cell is General carries no formatting, and saying so
  // with a matrix of nulls would make `createDataset` walk every cell for
  // nothing. Collapse it to `null`, which is the documented "no styling" value.
  if (formats && !formats.some((line) => line.some((entry) => entry !== null))) {
    formats = null;
  }
  return { columns, rows, formats };
}

export function parseCsvFile(file) {
  const extension = path.extname(String(file?.originalname || '')).toLowerCase();
  if (extension && extension !== '.csv') throw requestError('Choose a CSV file.', 415);
  const csvText = getCsvText(file);
  const result = Papa.parse(csvText, {
    delimiter: '',
    dynamicTyping: false,
    skipEmptyLines: false,
  });

  const fatalParseErrors = result.errors.filter((error) => error.code !== 'UndetectableDelimiter');
  if (fatalParseErrors.length > 0) {
    throw requestError('The CSV file is malformed.');
  }

  return normalizeRows(result.data);
}

function excelCellValue(cell, date1904 = false) {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'number'
    && typeof cell.numFmt === 'string'
    && /(?:d|m|y)(?:-|\/|\\|\\.)|\b\d{1,2}:\d{2}\b/i.test(cell.numFmt)) {
    const converted = excelSerialToUtcDate(value, date1904);
    if (converted) return converted;
  }
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) {
      if (value.result !== null && value.result !== undefined) return value.result;
      return `=${value.formula || value.sharedFormula}`;
    }
    if ('result' in value) {
      if (value.result !== null && value.result !== undefined) return value.result;
    }
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return value.text ?? '';
    if ('error' in value) return value.error;
    return JSON.stringify(value);
  }
  return value;
}

function validateWorkbookFile(file, extension) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.size === 0 || file.buffer.length === 0) {
    throw requestError('The uploaded file is empty.');
  }
  const isZipFile = file.buffer[0] === 0x50 && file.buffer[1] === 0x4b;
  const isOleFile = file.buffer.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
  if ((extension === '.xlsx' && !isZipFile) || (extension === '.xls' && !isOleFile)) {
    throw requestError(`The file contents do not match an ${extension} workbook.`, 415);
  }
}

async function loadWorkbook(file, extension) {
  validateWorkbookFile(file, extension);
  if (extension === '.xls') {
    try {
      return XLSX.read(file.buffer, { type: 'buffer', cellDates: true, raw: true });
    } catch {
      throw requestError('The Excel workbook is corrupted or unsupported.');
    }
  }
  let workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.buffer);
  } catch {
    throw requestError('The Excel workbook is corrupted or unsupported.');
  }
  return workbook;
}

function workbookSheetNames(workbook, extension) {
  return extension === '.xls'
    ? workbook.SheetNames
    : workbook.worksheets.map((worksheet) => worksheet.name);
}

export async function getWorkbookSheets(file) {
  const extension = path.extname(String(file?.originalname || '')).toLowerCase();
  if (!['.xls', '.xlsx'].includes(extension)) throw requestError('Choose an .xls or .xlsx workbook.', 415);
  const workbook = await loadWorkbook(file, extension);
  const sheets = workbookSheetNames(workbook, extension);
  if (sheets.length === 0) throw requestError('The Excel workbook has no worksheets.');
  return sheets;
}

export async function parseDatasetFile(file, requestedWorksheet) {
  const extension = path.extname(String(file?.originalname || '')).toLowerCase();
  if (extension === '.csv' || !extension) return parseCsvFile(file);
  if (!['.xls', '.xlsx'].includes(extension)) throw requestError('Only CSV, .xls, and .xlsx files are supported.', 415);
  const workbook = await loadWorkbook(file, extension);
  const sheetNames = workbookSheetNames(workbook, extension);
  if (sheetNames.length === 0) throw requestError('The Excel workbook has no worksheets.');
  const worksheetName = requestedWorksheet || sheetNames[0];
  if (!sheetNames.includes(worksheetName)) {
    throw requestError(`Worksheet "${worksheetName}" was not found. Choose one of: ${sheetNames.join(', ')}.`);
  }
  if (extension === '.xls') {
    const sheet = workbook.Sheets[worksheetName];
    const date1904 = workbook.Workbook?.WBProps?.date1904 === true;
    let range = null;
    if (sheet['!ref']) {
      range = XLSX.utils.decode_range(sheet['!ref']);
      if (range.e.r - range.s.r + 1 > MAX_CSV_ROWS + 6) {
        throw requestError(`Files may contain at most ${MAX_CSV_ROWS} data rows.`, 413);
      }
      if (range.e.c - range.s.c + 1 > MAX_CSV_COLUMNS) {
        throw requestError(`Files may contain at most ${MAX_CSV_COLUMNS} columns.`, 413);
      }
    }
    // SheetJS exposes the number format as `cell.z` and the raw value as
    // `cell.v`. Both are read from the same cell in one pass, so a format can
    // never be paired with a different row's value.
    const parsedRows = [];
    const parsedFormats = [];
    const rowCount = range ? range.e.r - range.s.r + 1 : 0;
    const columnCount = range ? range.e.c - range.s.c + 1 : 0;
    for (let rowOffset = 0; rowOffset < rowCount; rowOffset += 1) {
      const values = [];
      const formats = [];
      for (let columnOffset = 0; columnOffset < columnCount; columnOffset += 1) {
        const address = XLSX.utils.encode_cell({
          r: range.s.r + rowOffset,
          c: range.s.c + columnOffset,
        });
        const cell = sheet[address];
        if (cell?.t === 'n'
          && typeof cell.v === 'number'
          && typeof cell.z === 'string'
          && /(?:d|m|y)(?:-|\/|\\|\\.)|\b\d{1,2}:\d{2}\b/i.test(cell.z)) {
          values.push(excelSerialToUtcDate(cell.v, date1904) || (cell?.v ?? ''));
        } else {
          values.push(cell?.v ?? (cell?.f ? `=${cell.f}` : ''));
        }
        formats.push(xlsxToNumberFormat(cell?.z));
      }
      parsedRows.push(values);
      parsedFormats.push(formats);
    }
    return normalizeRows(parsedRows, parsedFormats);
  }
  const worksheet = workbook.getWorksheet(worksheetName);
  if (!worksheet) throw requestError(`Worksheet "${worksheetName}" could not be read.`);
  if (worksheet.actualRowCount > MAX_CSV_ROWS + 6) {
    throw requestError(`Files may contain at most ${MAX_CSV_ROWS} data rows.`, 413);
  }
  if (worksheet.columnCount > MAX_CSV_COLUMNS) {
    throw requestError(`Files may contain at most ${MAX_CSV_COLUMNS} columns.`, 413);
  }
  const parsedRows = [];
  const parsedFormats = [];
  const date1904 = workbook.properties?.date1904 === true;
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values = [];
    const formats = [];
    // ExcelJS exposes the number format as `cell.numFmt`. It is read beside the
    // value from the same cell object, so the pair can never drift apart.
    for (let column = 1; column <= worksheet.columnCount; column += 1) {
      const cell = row.getCell(column);
      values.push(excelCellValue(cell, date1904));
      formats.push(xlsxToNumberFormat(cell.numFmt));
    }
    parsedRows.push(values);
    parsedFormats.push(formats);
  });
  return normalizeRows(parsedRows, parsedFormats);
}

function safeOriginalFileName(originalName) {
  const baseName = path.basename(String(originalName || '').replace(/\\/g, '/'));
  const sanitized = baseName.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  if (!sanitized) throw requestError('The uploaded file must have a valid filename.');
  return sanitized;
}

function toDatasetSummary(dataset) {
  return {
    id: dataset._id.toString(),
    name: dataset.name,
    originalFileName: dataset.originalFileName,
    columns: dataset.columns,
    rowCount: dataset.rowCount,
    status: dataset.status,
    healthScore: dataset.healthScore,
    profiledAt: dataset.profiledAt,
    profilingSummary: dataset.profilingSummary,
    columnMetadata: dataset.columnMetadata,
    insights: dataset.insights,
    relationships: dataset.relationships,
    scoreBreakdown: dataset.scoreBreakdown,
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
  };
}

/**
 * Builds a row's `formatting` map from a captured number-format line.
 *
 * Only cells that actually carry a format are written, so a workbook whose
 * every cell is General stores nothing at all. The returned object is keyed by
 * column name — the same key the grid, the style patcher and the XLSX writer
 * all use — so an imported format behaves exactly like one applied by hand.
 *
 * @param {Array<object|null>|null} line one entry per column, or null
 * @param {Array<string>} columns
 * @returns {object|null} the formatting map, or null when the row has none
 */
function formattingFromMatrix(line, columns) {
  if (!Array.isArray(line)) return null;
  const formatting = {};
  for (let index = 0; index < columns.length; index += 1) {
    const numberFormat = line[index];
    if (!numberFormat || typeof numberFormat !== 'object') continue;
    formatting[columns[index]] = { numberFormat };
  }
  return Object.keys(formatting).length > 0 ? formatting : null;
}

export async function createDataset({ ownerId, requestedName, file, worksheet }) {
  const { columns, rows, formats } = await parseDatasetFile(file, worksheet);
  const originalFileName = safeOriginalFileName(file.originalname);
  const defaultName = path.parse(originalFileName).name.trim();
  const name = (requestedName || defaultName).trim();
  if (!name || name.length > 100) {
    throw requestError('Dataset name must be between 1 and 100 characters.');
  }

  const dataset = await Dataset.create({
    ownerId,
    name,
    originalFileName,
    columns,
    rowCount: rows.length,
    status: 'processing',
  });

  let profile;
  try {
    for (let start = 0; start < rows.length; start += CSV_INSERT_BATCH_SIZE) {
      const batch = rows.slice(start, start + CSV_INSERT_BATCH_SIZE).map((values, offset) => {
        const rowIndex = start + offset;
        const document = {
          datasetId: dataset._id,
          rowIndex,
          rowData: Object.fromEntries(columns.map((column, columnIndex) => [column, values[columnIndex]])),
        };
        // A workbook's number formats arrive as presentation beside the value.
        // They are written to `formatting` — never into `rowData` — so an
        // imported ₹1,23,456.78 is stored as the number 1234567.89 and drawn
        // with its format, exactly as a locally formatted cell is.
        const formatting = formattingFromMatrix(formats?.[rowIndex], columns);
        if (formatting) document.formatting = formatting;
        return document;
      });
      await DatasetRow.insertMany(batch, { ordered: true });
    }
    profile = await profileStoredDataset({ datasetId: dataset._id, dataset });
    if (!profile) throw new Error('Dataset could not be profiled after upload.');
  } catch (error) {
    try {
      await DatasetRow.deleteMany({ datasetId: dataset._id });
      await Dataset.deleteOne({ _id: dataset._id });
    } catch (cleanupError) {
      console.error('Dataset upload rollback failed:', cleanupError.message);
      throw new Error('Dataset upload failed and cleanup could not be completed.', { cause: error });
    }
    throw error;
  }

  return {
    dataset: toDatasetSummary(dataset),
    upload: {
      rowCount: rows.length,
      columnCount: columns.length,
      fileSizeBytes: file.size,
      healthScore: profile.healthScore,
    },
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listDatasets({
  ownerId,
  page,
  limit,
  search = '',
  sortBy = 'createdAt',
  order = 'desc',
}) {
  const filter = { ownerId };
  if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' };
  const direction = order === 'asc' ? 1 : -1;
  const sort = sortBy === 'name'
    ? { name: direction, _id: direction }
    : { createdAt: direction, _id: direction };
  let datasetQuery = Dataset.find(filter)
    .select('name originalFileName rowCount columns status healthScore createdAt profiledAt')
    .sort(sort);
  if (sortBy === 'name') {
    datasetQuery = datasetQuery.collation({ locale: 'en', strength: 2 });
  }
  datasetQuery = datasetQuery
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();
  const [datasets, total] = await Promise.all([
    datasetQuery,
    Dataset.countDocuments(filter),
  ]);
  return {
    datasets: datasets.map(toDatasetSummary),
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
}

export async function getDataset({ ownerId, datasetId }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns rowCount status healthScore profiledAt profilingSummary columnMetadata insights relationships scoreBreakdown createdAt updatedAt')
    .lean();
  return dataset ? toDatasetSummary(dataset) : null;
}

export async function getDatasetRows({ ownerId, datasetId, page, limit, search = '' }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('_id rowCount columns')
    .lean();
  if (!dataset) return null;

  // The legacy preview only ever shows the default worksheet. Without this
  // scope the search silently mixed rows from every duplicated worksheet.
  const filter = {
    datasetId: dataset._id,
    $or: [{ sheetId: { $exists: false } }, { sheetId: null }],
  };
  if (search) {
    const terms = search.split(/\s+/).filter(Boolean).slice(0, 20);
    filter.$and = terms.map((term) => ({
      $or: dataset.columns.map((column) => {
        const normalizedTerm = escapeRegex(term.trim()).replace(/\s+/g, '\\s+');
        return { [`rowData.${column}`]: { $regex: normalizedTerm, $options: 'i' } };
      }),
    }));
  }

  // Bound the count so a search over a large dataset cannot scan every row
  // just to render a page number.
  const COUNT_CAP = 10000;
  const [rows, total] = await Promise.all([
    DatasetRow.find(filter)
      .select('rowIndex rowData')
      .sort({ rowIndex: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    DatasetRow.countDocuments(filter).limit(COUNT_CAP),
  ]);
  return {
    rows: rows.map((row) => ({
      id: row._id.toString(),
      datasetId: dataset._id.toString(),
      rowIndex: row.rowIndex,
      rowData: row.rowData,
    })),
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
      datasetTotal: dataset.rowCount,
      search: search || '',
      columnsSearched: dataset.columns,
    },
  };
}

export async function getDatasetRow({ ownerId, datasetId, rowId }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('_id')
    .lean();
  if (!dataset) return null;

  const row = await DatasetRow.findOne({ _id: rowId, datasetId: dataset._id })
    .select('_id rowIndex rowData')
    .lean();
  if (!row) return null;

  return {
    id: row._id.toString(),
    datasetId: dataset._id.toString(),
    rowIndex: row.rowIndex,
    rowData: row.rowData,
  };
}

/**
 * Updates dataset-level preferences that change how values are interpreted.
 * Kept separate from profile data so a preference change never invalidates the
 * stored statistics.
 */
export async function updateDatasetPreferences({ ownerId, datasetId, dateFormat }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId }).select('_id dateFormat');
  if (!dataset) return null;
  const patch = {};
  if (dateFormat !== undefined) patch.dateFormat = dateFormat;
  if (Object.keys(patch).length > 0) {
    await Dataset.updateOne({ _id: dataset._id, ownerId }, { $set: patch });
  }
  return { dateFormat: patch.dateFormat ?? dataset.dateFormat ?? 'auto' };
}

export async function deleteDataset({ ownerId, datasetId }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId }).select('_id');
  if (!dataset) return false;

  // Every dataset-owned collection must be removed in the same pass, otherwise
  // worksheets survive as orphans that no dataset can ever address.
  await DatasetRow.deleteMany({ datasetId: dataset._id });
  await DatasetSheet.deleteMany({ datasetId: dataset._id });
  // Saved views belong to this workbook. Leaving them behind would accumulate
  // orphan documents forever; they are unreachable through the API, but they are
  // still user data that must be deleted with its owner.
  await FilterView.deleteMany({ datasetId: dataset._id, ownerId });
  await Dataset.deleteOne({ _id: dataset._id, ownerId });
  return true;
}
