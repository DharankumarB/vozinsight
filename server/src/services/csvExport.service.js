import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { dateValue } from './visualiq.service.js';

const NUMERIC_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const FORMULA_PREFIX = /^[\s\u0000-\u001f\u007f-\u009f\ufeff]*[=+\-@]/u;

function isValidNumericCell(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) return false;
  return Number.isFinite(Number(trimmed));
}

export function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date
    ? `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}`
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);

  if (isValidNumericCell(value)) return text;
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

export function serializeCsvRow(values) {
  return values.map((value) => {
    const text = sanitizeCsvCell(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',');
}

export function safeCsvFilename(originalFileName, datasetName) {
  const source = String(originalFileName || datasetName || 'dataset.csv');
  const basename = source.replace(/\\/g, '/').split('/').pop() || 'dataset.csv';
  const sanitized = basename
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  const stem = sanitized.replace(/\.[^.]*$/, '') || 'dataset';
  return `${stem}.csv`;
}

function formatDate(value) {
  const date = dateValue(value);
  if (!date) return String(value ?? '');
  return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
}

async function* csvChunks(columns, cursor, dateFilter, searchTerms, dateColumns = new Set()) {
  try {
    yield `${serializeCsvRow(columns)}\r\n`;
    for await (const document of cursor) {
      const row = document.rowData || {};
      if (dateFilter) {
        const date = dateValue(row[dateFilter.dateColumn]);
        if (!date || date < dateFilter.start || date > dateFilter.end) continue;
      }
      if (searchTerms?.length) {
        const searchable = columns.map((column) => String(row[column] ?? '').replace(/\s+/g, ' ').trim()).join(' ').toLocaleLowerCase('en-US');
        if (!searchTerms.every((term) => searchable.includes(term))) continue;
      }
      yield `${serializeCsvRow(columns.map((column) => dateColumns.has(column)
        ? (dateValue(row[column]) ? formatDate(row[column]) : row[column])
        : row[column]))}\r\n`;
    }
  } finally {
    await cursor.close();
  }
}

function invalidDateColumnError() {
  const error = new Error('Choose a profiled date column to filter this CSV export.');
  error.statusCode = 400;
  return error;
}

export async function openDatasetCsvExport({
  ownerId,
  datasetId,
  startDate,
  endDate,
  dateColumn,
  search = '',
}) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns columnMetadata')
    .lean();
  if (!dataset) return null;

  let dateFilter = null;
  if (startDate || endDate) {
    const metadata = dataset.columnMetadata?.find((column) => column.name === dateColumn);
    if (!metadata || metadata.type !== 'date') throw invalidDateColumnError();
    dateFilter = {
      dateColumn,
      start: startDate ? new Date(`${startDate}T00:00:00.000Z`) : new Date(-8640000000000000),
      end: endDate ? new Date(`${endDate}T23:59:59.999Z`) : new Date(8640000000000000),
    };
  }

  const cursor = DatasetRow.find({ datasetId: dataset._id })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor({ batchSize: 500 });
  const dateColumns = new Set((dataset.columnMetadata || [])
    .filter((column) => column.type === 'date')
    .map((column) => column.name));

  return {
    filename: safeCsvFilename(
      dateFilter ? `${dataset.name}-${startDate || 'earliest'}-to-${endDate || 'latest'}.csv` : dataset.originalFileName,
      dataset.name,
    ),
    csv: csvChunks(
      dataset.columns,
      cursor,
      dateFilter,
      search ? search.split(/\s+/).filter(Boolean).map((term) => term.toLocaleLowerCase('en-US')).slice(0, 20) : [],
      dateColumns,
    ),
  };
}
