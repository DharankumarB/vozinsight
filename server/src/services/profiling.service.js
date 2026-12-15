import { calculateHealthScore } from '../config/healthScore.js';

const TYPE_ORDER = ['number', 'date', 'boolean', 'string'];
const NUMERIC_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/;
const SLASH_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const YEAR_SLASH_DATE_PATTERN = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
const MONTHS = new Map([
  ['jan', 1], ['january', 1], ['feb', 2], ['february', 2],
  ['mar', 3], ['march', 3], ['apr', 4], ['april', 4],
  ['may', 5], ['jun', 6], ['june', 6], ['jul', 7], ['july', 7],
  ['aug', 8], ['august', 8], ['sep', 9], ['sept', 9], ['september', 9],
  ['oct', 10], ['october', 10], ['nov', 11], ['november', 11],
  ['dec', 12], ['december', 12],
]);

function roundToTwo(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isMissingValue(value) {
  return value === null
    || value === undefined
    || (typeof value === 'string' && value.trim().length === 0);
}

function parseNumericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) return null;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : null;
}

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function isDateValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  let match = ISO_DATE_PATTERN.exec(trimmed);
  if (match) {
    const [, year, month, day] = match;
    return isValidCalendarDate(Number(year), Number(month), Number(day))
      && Number.isFinite(Date.parse(trimmed));
  }

  match = YEAR_SLASH_DATE_PATTERN.exec(trimmed);
  if (match) {
    const [, year, month, day] = match;
    return isValidCalendarDate(Number(year), Number(month), Number(day));
  }

  match = SLASH_DATE_PATTERN.exec(trimmed);
  if (match) {
    const [, first, second, year] = match.map(Number);
    const month = first > 12 ? second : first;
    const day = first > 12 ? first : second;
    return isValidCalendarDate(year, month, day);
  }

  const monthNameMatch = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(trimmed)
    || /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (!monthNameMatch) return false;

  const firstIsMonth = Number.isNaN(Number(monthNameMatch[1]));
  const day = Number(firstIsMonth ? monthNameMatch[2] : monthNameMatch[1]);
  const monthName = (firstIsMonth ? monthNameMatch[1] : monthNameMatch[2]).toLowerCase();
  const year = Number(monthNameMatch[3]);
  const month = MONTHS.get(monthName);
  return month !== undefined && isValidCalendarDate(year, month, day);
}

function classifyValue(value) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return Number.isFinite(value) ? 'number' : 'string';
  if (typeof value !== 'string') return 'string';

  const trimmed = value.trim();
  if (/^(true|false)$/i.test(trimmed)) return 'boolean';
  if (isDateValue(trimmed)) return 'date';
  if (parseNumericValue(trimmed) !== null) return 'number';
  return 'string';
}

function looksLikeIdentifierName(name) {
  const normalized = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  const tokens = normalized.split(/[^a-z0-9]+/);
  return tokens.some((token) => [
    'id',
    'identifier',
    'uuid',
    'guid',
    'key',
    'code',
    'sku',
    'phone',
    'zip',
    'postal',
  ].includes(token));
}

function hasLeadingZeroIdentifier(values) {
  return values.some((value) => typeof value === 'string' && /^[+-]?0\d+$/.test(value.trim()));
}

function analyzeColumnType(name, values) {
  const meaningfulValues = values.filter((value) => !isMissingValue(value));
  if (meaningfulValues.length === 0) {
    return { type: 'empty', detectedTypes: ['empty'], isIdentifier: false };
  }

  const valueTypes = [...new Set(meaningfulValues.map(classifyValue))]
    .sort((left, right) => TYPE_ORDER.indexOf(left) - TYPE_ORDER.indexOf(right));
  const isNumericIdentifier = valueTypes.length === 1
    && valueTypes[0] === 'number'
    && (looksLikeIdentifierName(name) || hasLeadingZeroIdentifier(meaningfulValues));
  if (isNumericIdentifier) {
    return { type: 'string', detectedTypes: ['string'], isIdentifier: true };
  }
  if (valueTypes.length > 1) {
    return { type: 'mixed', detectedTypes: valueTypes, isIdentifier: false };
  }
  return { type: valueTypes[0], detectedTypes: valueTypes, isIdentifier: false };
}

function stableValue(value) {
  if (value === undefined) return 'undefined:';
  if (value === null) return 'null:';
  if (value instanceof Date) return `date:${value.toISOString()}`;
  if (Array.isArray(value)) return `array:[${value.map(stableValue).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableValue(value[key])}`);
    return `object:{${entries.join(',')}}`;
  }
  return `${typeof value}:${JSON.stringify(value)}`;
}

function rowValue(row, column, index) {
  return Array.isArray(row) ? row[index] : row?.[column];
}

function countDuplicateRows(rows, columns) {
  const seen = new Set();
  let duplicateRowCount = 0;
  for (const row of rows) {
    const representation = JSON.stringify(
      columns.map((column, index) => stableValue(rowValue(row, column, index))),
    );
    if (seen.has(representation)) duplicateRowCount += 1;
    else seen.add(representation);
  }
  return duplicateRowCount;
}

function calculateNumericStatistics(values) {
  let minimum = Infinity;
  let maximum = -Infinity;
  let sum = 0;
  let sumIsFinite = true;
  let mean = 0;
  let count = 0;

  for (const value of values) {
    if (isMissingValue(value)) continue;
    const numeric = parseNumericValue(value);
    if (numeric === null) continue;

    count += 1;
    minimum = Math.min(minimum, numeric);
    maximum = Math.max(maximum, numeric);
    if (sumIsFinite) {
      const nextSum = sum + numeric;
      if (Number.isFinite(nextSum)) sum = nextSum;
      else sumIsFinite = false;
    }
    mean = mean * ((count - 1) / count) + numeric / count;
  }

  return {
    minimum: count > 0 ? minimum : null,
    maximum: count > 0 ? maximum : null,
    sum: count > 0 && sumIsFinite ? (Object.is(sum, -0) ? 0 : sum) : null,
    mean: count > 0 && Number.isFinite(mean) ? (Object.is(mean, -0) ? 0 : mean) : null,
    count,
  };
}

function summarizeCategories(values, type) {
  const frequencies = new Map();
  for (const value of values) {
    if (isMissingValue(value)) continue;
    const rawValue = String(value);
    const category = type === 'boolean' ? rawValue.trim().toLowerCase() : rawValue;
    frequencies.set(category, (frequencies.get(category) || 0) + 1);
  }

  const topValues = [...frequencies.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'en'))
    .slice(0, 5);
  return {
    uniqueValueCount: frequencies.size,
    topValues,
  };
}

export function profileDataset({ columns, rows }) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const totalRows = safeRows.length;
  const totalColumns = safeColumns.length;
  const totalCells = totalRows * totalColumns;
  let totalMissingCells = 0;

  const columnMetadata = safeColumns.map((name, columnIndex) => {
    const values = safeRows.map((row) => rowValue(row, name, columnIndex));
    const missingCount = values.filter(isMissingValue).length;
    totalMissingCells += missingCount;
    const typeAnalysis = analyzeColumnType(name, values);
    const uniqueValues = new Set(
      values
        .filter((value) => !isMissingValue(value))
        .map((value) => typeAnalysis.type === 'boolean'
          ? String(value).trim().toLowerCase()
          : stableValue(value)),
    );
    const column = {
      name,
      ...typeAnalysis,
      missingCount,
      missingPercentage: totalRows > 0 ? roundToTwo((missingCount / totalRows) * 100) : 0,
      uniqueCount: uniqueValues.size,
    };

    if (typeAnalysis.detectedTypes.includes('number')) {
      column.numericStatistics = calculateNumericStatistics(values);
    }
    if (['string', 'boolean', 'empty'].includes(typeAnalysis.type)) {
      column.categoricalSummary = summarizeCategories(values, typeAnalysis.type);
    }
    return column;
  });

  const duplicateRowCount = countDuplicateRows(safeRows, safeColumns);
  const mixedTypeColumns = columnMetadata
    .filter((column) => column.type === 'mixed')
    .map(({ name, detectedTypes }) => ({ name, types: detectedTypes }));
  const summary = {
    totalRows,
    totalColumns,
    totalCells,
    totalMissingCells,
    overallMissingPercentage: totalCells > 0
      ? roundToTwo((totalMissingCells / totalCells) * 100)
      : 0,
    duplicateRowCount,
    mixedTypeColumnCount: mixedTypeColumns.length,
    mixedTypeColumns,
  };
  const scoreBreakdown = calculateHealthScore({
    totalCells,
    totalMissingCells,
    totalRows,
    duplicateRowCount,
    totalColumns,
    mixedTypeColumnCount: mixedTypeColumns.length,
  });

  return {
    summary,
    columns: columnMetadata,
    healthScore: scoreBreakdown.score,
    scoreBreakdown,
  };
}
