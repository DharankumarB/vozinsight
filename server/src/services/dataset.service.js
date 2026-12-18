import path from 'node:path';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import {
  CSV_INSERT_BATCH_SIZE,
  MAX_CSV_COLUMNS,
  MAX_CSV_ROWS,
} from '../utils/dataset.constants.js';
import { profileStoredDataset } from './profiling.persistence.service.js';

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

function normalizeRows(parsedRows) {
  if (!Array.isArray(parsedRows) || parsedRows.length === 0 || !Array.isArray(parsedRows[0])) {
    throw requestError('The file must include a header row.');
  }
  const columns = parsedRows[0].map((column) => String(column ?? '').trim());
  if (columns.length === 0 || columns.some((column) => column.length === 0)) {
    throw requestError('Column names cannot be empty.');
  }
  const normalizedColumns = columns.map((column) => column.toLocaleLowerCase('en-US'));
  if (new Set(normalizedColumns).size !== normalizedColumns.length) {
    throw requestError('Column names must be unique.');
  }
  if (columns.length > MAX_CSV_COLUMNS) {
    throw requestError(`Files may contain at most ${MAX_CSV_COLUMNS} columns.`, 413);
  }
  const rows = parsedRows.slice(1);
  if (rows.length === 0) throw requestError('The file must contain at least one data row.');
  if (rows.length > MAX_CSV_ROWS) throw requestError(`Files may contain at most ${MAX_CSV_ROWS} data rows.`, 413);
  for (let index = 0; index < rows.length; index += 1) {
    if (!Array.isArray(rows[index]) || rows[index].length !== columns.length) {
      throw requestError(`Row ${index + 2} has an inconsistent number of columns.`);
    }
  }
  return { columns, rows };
}

export function parseCsvFile(file) {
  const extension = path.extname(String(file?.originalname || '')).toLowerCase();
  if (extension && extension !== '.csv') throw requestError('Choose a CSV file.', 415);
  const csvText = getCsvText(file);
  const result = Papa.parse(csvText, {
    delimiter: '',
    dynamicTyping: false,
    skipEmptyLines: 'greedy',
  });

  const fatalParseErrors = result.errors.filter((error) => error.code !== 'UndetectableDelimiter');
  if (fatalParseErrors.length > 0) {
    throw requestError('The CSV file is malformed.');
  }

  return normalizeRows(result.data);
}

function excelCellValue(cell) {
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('result' in value) return value.result ?? '';
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return value.text ?? '';
    return '';
  }
  return String(value);
}

export async function parseDatasetFile(file) {
  const extension = path.extname(String(file?.originalname || '')).toLowerCase();
  if (extension === '.csv' || !extension) return parseCsvFile(file);
  if (extension === '.xls') throw requestError('Legacy .xls files are not supported. Save the workbook as .xlsx or CSV.', 415);
  if (extension !== '.xlsx') throw requestError('Only CSV and .xlsx files are supported.', 415);
  if (!file || !Buffer.isBuffer(file.buffer) || file.size === 0 || file.buffer.length === 0) {
    throw requestError('The uploaded file is empty.');
  }
  if (file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) throw requestError('The file contents do not match an .xlsx workbook.', 415);
  let workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.buffer);
  } catch {
    throw requestError('The Excel workbook is corrupted or unsupported.');
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw requestError('The Excel workbook has no worksheets.');
  const parsedRows = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values = [];
    for (let column = 1; column <= worksheet.columnCount; column += 1) values.push(excelCellValue(row.getCell(column)));
    parsedRows.push(values);
  });
  return normalizeRows(parsedRows);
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
    scoreBreakdown: dataset.scoreBreakdown,
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
  };
}

export async function createDataset({ ownerId, requestedName, file }) {
  const { columns, rows } = await parseDatasetFile(file);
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
    status: 'ready',
  });

  let profile;
  try {
    for (let start = 0; start < rows.length; start += CSV_INSERT_BATCH_SIZE) {
      const batch = rows.slice(start, start + CSV_INSERT_BATCH_SIZE).map((values, offset) => ({
        datasetId: dataset._id,
        rowIndex: start + offset,
        rowData: Object.fromEntries(columns.map((column, columnIndex) => [column, values[columnIndex]])),
      }));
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
    .select('name originalFileName columns rowCount status healthScore profiledAt profilingSummary columnMetadata scoreBreakdown createdAt updatedAt')
    .lean();
  return dataset ? toDatasetSummary(dataset) : null;
}

export async function getDatasetRows({ ownerId, datasetId, page, limit }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('_id rowCount')
    .lean();
  if (!dataset) return null;

  const rows = await DatasetRow.find({ datasetId: dataset._id })
    .select('rowIndex rowData')
    .sort({ rowIndex: 1, _id: 1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();
  return {
    rows: rows.map((row) => ({ rowIndex: row.rowIndex, rowData: row.rowData })),
    pagination: {
      page,
      limit,
      total: dataset.rowCount,
      pages: Math.ceil(dataset.rowCount / limit),
    },
  };
}

export async function deleteDataset({ ownerId, datasetId }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId }).select('_id');
  if (!dataset) return false;

  await DatasetRow.deleteMany({ datasetId: dataset._id });
  await Dataset.deleteOne({ _id: dataset._id, ownerId });
  return true;
}
