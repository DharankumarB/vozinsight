import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';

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
    ? value.toISOString()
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

async function* csvChunks(columns, cursor) {
  try {
    yield `${serializeCsvRow(columns)}\r\n`;
    for await (const document of cursor) {
      const row = document.rowData || {};
      yield `${serializeCsvRow(columns.map((column) => row[column]))}\r\n`;
    }
  } finally {
    await cursor.close();
  }
}

export async function openDatasetCsvExport({ ownerId, datasetId }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName columns')
    .lean();
  if (!dataset) return null;

  const cursor = DatasetRow.find({ datasetId: dataset._id })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor({ batchSize: 500 });

  return {
    filename: safeCsvFilename(dataset.originalFileName, dataset.name),
    csv: csvChunks(dataset.columns, cursor),
  };
}
