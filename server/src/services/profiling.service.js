import { calculateHealthScore } from '../config/healthScore.js';
import { parseDateValue, validCalendarDate } from '../utils/date.js';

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
  if (value instanceof Date) return Number.isFinite(value.getTime());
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
    if (first > 12 && second <= 12) return isValidCalendarDate(year, second, first);
    if (second > 12 && first <= 12) return isValidCalendarDate(year, first, second);
    return false;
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
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? 'date' : 'string';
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

function looksLikeDateName(name) {
  return /(?:^|[^a-z])(date|dob|birth|expiry|expire|issued|effective|maturity)(?:[^a-z]|$)/i.test(name);
}

function hasLeadingZeroIdentifier(values) {
  return values.some((value) => typeof value === 'string' && /^[+-]?0\d+$/.test(value.trim()));
}

function analyzeColumnType(name, values) {
  const meaningfulValues = values.filter((value) => !isMissingValue(value));
  if (meaningfulValues.length === 0) {
    return { type: 'empty', detectedTypes: ['empty'], isIdentifier: false, invalidValueCount: 0 };
  }

  const typeCounts = new Map();
  for (const value of meaningfulValues) {
    const type = classifyValue(value);
    typeCounts.set(type, (typeCounts.get(type) || 0) + 1);
  }
  const valueTypes = [...typeCounts.keys()]
    .sort((left, right) => TYPE_ORDER.indexOf(left) - TYPE_ORDER.indexOf(right));
  const invalidValueCount = valueTypes.length > 1
    ? meaningfulValues.length - Math.max(...typeCounts.values())
    : 0;
  const dateNamedColumn = looksLikeDateName(name);
  const isSerialDateColumn = dateNamedColumn
    && valueTypes.length === 1
    && valueTypes[0] === 'number'
    && meaningfulValues.every((value) => typeof value === 'number'
      && Number.isFinite(value) && value >= 1 && value <= 2958465);
  if (isSerialDateColumn) {
    return { type: 'date', semanticType: 'date', detectedTypes: ['date'], isIdentifier: false, invalidValueCount: 0 };
  }
  const isNumericIdentifier = valueTypes.length === 1
    && valueTypes[0] === 'number'
    && (looksLikeIdentifierName(name) || hasLeadingZeroIdentifier(meaningfulValues));
  if (isNumericIdentifier) {
    return { type: 'string', semanticType: 'identifier', detectedTypes: ['string'], isIdentifier: true, invalidValueCount: 0 };
  }
  if (valueTypes.length > 1) {
    const expectedType = valueTypes.find((type) => typeCounts.get(type) === Math.max(...typeCounts.values()));
    return { type: 'mixed', semanticType: 'mixed', detectedTypes: valueTypes, expectedType, isIdentifier: false, invalidValueCount };
  }
  if (looksLikeIdentifierName(name)) {
    return {
      type: valueTypes[0],
      semanticType: 'identifier',
      detectedTypes: valueTypes,
      expectedType: valueTypes[0],
      isIdentifier: true,
      invalidValueCount: 0,
    };
  }
  if (valueTypes[0] === 'string') {
    const distinctRatio = new Set(meaningfulValues.map((value) => String(value))).size / meaningfulValues.length;
    const averageLength = meaningfulValues.reduce((total, value) => total + String(value).trim().length, 0)
      / meaningfulValues.length;
    return {
      type: 'string',
      semanticType: distinctRatio >= 0.8 && averageLength >= 40 ? 'text' : 'categorical',
      detectedTypes: valueTypes,
      expectedType: valueTypes[0],
      isIdentifier: false,
      invalidValueCount: 0,
    };
  }
  return {
    type: valueTypes[0],
    semanticType: valueTypes[0],
    detectedTypes: valueTypes,
    expectedType: valueTypes[0],
    isIdentifier: false,
    invalidValueCount: 0,
  };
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
  if (Array.isArray(row)) return row[index];
  const source = row?.rowData && typeof row.rowData === 'object' ? row.rowData : row;
  return source?.[column];
}

function recordReference(row, value) {
  const reference = {
    rowIndex: Number.isInteger(row?.__rowIndex) ? row.__rowIndex : null,
  };
  if (value !== undefined) reference.value = value;
  if (typeof row?.__recordId === 'string') reference.recordId = row.__recordId;
  return reference;
}

function analyzeDuplicateRows(rows, columns) {
  const seen = new Set();
  let duplicateRowCount = 0;
  const affectedRows = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const representation = JSON.stringify(
      columns.map((column, index) => stableValue(rowValue(row, column, index))),
    );
    if (seen.has(representation)) {
      duplicateRowCount += 1;
      if (affectedRows.length < 10) affectedRows.push(recordReference(row));
    }
    else seen.add(representation);
  }
  return { duplicateRowCount, affectedRows };
}

function analyzeIdentifierDuplicates(rows, column, columnIndex) {
  const seen = new Set();
  let duplicateCount = 0;
  const affectedRows = [];
  for (let index = 0; index < rows.length; index += 1) {
    const value = rowValue(rows[index], column.name, columnIndex);
    if (isMissingValue(value)) continue;
    const key = stableValue(value);
    if (seen.has(key)) {
      duplicateCount += 1;
      if (affectedRows.length < 10) affectedRows.push(recordReference(rows[index], value));
    } else {
      seen.add(key);
    }
  }
  return { duplicateCount, affectedRows };
}

function analyzeFormattingInconsistencies(rows, column, columnIndex) {
  const grouped = new Map();
  for (let index = 0; index < rows.length; index += 1) {
    const value = rowValue(rows[index], column.name, columnIndex);
    if (isMissingValue(value)) continue;
    const raw = String(value);
    const normalized = raw.normalize('NFKC').trim().toLocaleLowerCase('en-US');
    const group = grouped.get(normalized) || [];
    group.push({ row: rows[index], index, value });
    grouped.set(normalized, group);
  }

  const affectedRows = [];
  const examples = new Set();
  let affectedCount = 0;
  for (const group of grouped.values()) {
    if (new Set(group.map((item) => String(item.value))).size < 2) continue;
    affectedCount += group.length;
    for (const item of group) {
      if (affectedRows.length < 10) affectedRows.push(recordReference(item.row, item.value));
      if (examples.size < 5) examples.add(String(item.value));
    }
  }
  return { affectedCount, affectedRows, examples: [...examples] };
}

function sampleColumnRows(rows, column, columnIndex, predicate, limit = 10) {
  const examples = new Set();
  const affectedRows = [];
  let affectedCount = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const value = rowValue(rows[index], column, columnIndex);
    if (!predicate(value)) continue;
    affectedCount += 1;
    if (affectedRows.length < limit) affectedRows.push(recordReference(rows[index], value));
    if (value !== null && value !== undefined && examples.size < 5) examples.add(String(value));
  }
  return { affectedCount, affectedRows, examples: [...examples] };
}

function qualityIssue(type, column, affectedRecordCount, affectedRows, exampleValues, explanation, recommendation) {
  return {
    type,
    column: column || null,
    affectedRecordCount,
    affectedRows,
    exampleValues,
    explanation,
    recommendation,
  };
}

function calculateNumericStatistics(values) {
  let minimum = Infinity;
  let maximum = -Infinity;
  let sum = 0;
  let sumIsFinite = true;
  let mean = 0;
  let squaredDeviation = 0;
  let count = 0;
  const numericValues = [];

  for (const value of values) {
    if (isMissingValue(value)) continue;
    const numeric = parseNumericValue(value);
    if (numeric === null) continue;

    count += 1;
    numericValues.push(numeric);
    minimum = Math.min(minimum, numeric);
    maximum = Math.max(maximum, numeric);
    if (sumIsFinite) {
      const nextSum = sum + numeric;
      if (Number.isFinite(nextSum)) sum = nextSum;
      else sumIsFinite = false;
    }
    const previousMean = mean;
    mean = mean * ((count - 1) / count) + numeric / count;
    squaredDeviation += (numeric - previousMean) * (numeric - mean);
  }

  numericValues.sort((left, right) => left - right);
  const median = count === 0
    ? null
    : count % 2 === 1
      ? numericValues[Math.floor(count / 2)]
      : numericValues[count / 2 - 1] / 2 + numericValues[count / 2] / 2;
  const quantile = (fraction) => {
    const position = (count - 1) * fraction;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return numericValues[lower] + (numericValues[upper] - numericValues[lower]) * (position - lower);
  };
  const lowerQuartile = count > 0 ? quantile(0.25) : null;
  const upperQuartile = count > 0 ? quantile(0.75) : null;
  const interquartileRange = count > 0 ? upperQuartile - lowerQuartile : null;
  const rawLowerOutlierBound = count > 0 ? lowerQuartile - 1.5 * interquartileRange : null;
  const rawUpperOutlierBound = count > 0 ? upperQuartile + 1.5 * interquartileRange : null;
  const lowerOutlierBound = count > 0 && Number.isFinite(rawLowerOutlierBound)
    ? rawLowerOutlierBound
    : -Number.MAX_VALUE;
  const upperOutlierBound = count > 0 && Number.isFinite(rawUpperOutlierBound)
    ? rawUpperOutlierBound
    : Number.MAX_VALUE;
  const binCount = count > 0 ? Math.min(20, Math.max(1, Math.ceil(Math.sqrt(count)))) : 0;
  const halfRange = count > 0 ? maximum / 2 - minimum / 2 : 0;
  const binEdge = (fraction) => minimum * (1 - fraction) + maximum * fraction;
  const bins = Array.from({ length: binCount }, (_, index) => ({
    from: binEdge(index / binCount),
    to: binEdge((index + 1) / binCount),
    count: 0,
  }));
  for (const numeric of numericValues) {
    const position = halfRange === 0 ? 0 : (numeric / 2 - minimum / 2) / halfRange;
    const index = Math.min(binCount - 1, Math.floor(position * binCount));
    bins[index].count += 1;
  }
  return {
    minimum: count > 0 ? minimum : null,
    maximum: count > 0 ? maximum : null,
    sum: count > 0 && sumIsFinite ? (Object.is(sum, -0) ? 0 : sum) : null,
    mean: count > 0 && Number.isFinite(mean) ? (Object.is(mean, -0) ? 0 : mean) : null,
    count,
    median,
    standardDeviation: count > 0 && Number.isFinite(squaredDeviation)
      ? Math.sqrt(squaredDeviation / count)
      : null,
    outlierCount: count > 0
      ? numericValues.filter((value) => value < lowerOutlierBound || value > upperOutlierBound).length
      : 0,
    outlierBounds: count > 0 ? { minimum: lowerOutlierBound, maximum: upperOutlierBound } : null,
    distribution: bins,
  };
}

function summarizeCategories(values, type) {
  const frequencies = new Map();
  const validCount = values.filter((value) => !isMissingValue(value)).length;
  for (const value of values) {
    if (isMissingValue(value)) continue;
    const rawValue = String(value);
    const category = type === 'boolean' ? rawValue.trim().toLowerCase() : rawValue;
    frequencies.set(category, (frequencies.get(category) || 0) + 1);
  }

  const topValues = [...frequencies.entries()]
    .map(([value, count]) => ({
      value,
      count,
      percentage: validCount > 0 ? roundToTwo((count / validCount) * 100) : 0,
    }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'en'))
    .slice(0, 5);
  const allFrequencies = [...frequencies.entries()]
    .map(([value, count]) => ({
      value,
      count,
      percentage: validCount > 0 ? roundToTwo((count / validCount) * 100) : 0,
    }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'en'));
  return {
    uniqueValueCount: frequencies.size,
    topValues,
    frequencies: allFrequencies.slice(0, 100),
    frequenciesTruncated: allFrequencies.length > 100,
  };
}

function dateValue(value) {
  return parseDateValue(value, { allowSerial: true });
}

function datePeriod(date, period) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  if (period === 'month') return `${year}-${month}`;
  if (period === 'day') return `${year}-${month}-${String(date.getUTCDate()).padStart(2, '0')}`;
  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7));
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((thursday - firstThursday) / 86400000
    - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function summarizeDates(values) {
  const dates = values.map(dateValue).filter(Boolean).sort((left, right) => left - right);
  const byPeriod = (period) => {
    const counts = new Map();
    for (const date of dates) {
      const key = datePeriod(date, period);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const entries = [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
    return { periods: entries.slice(0, 200).map(([periodKey, count]) => ({ period: periodKey, count })), truncated: entries.length > 200 };
  };
  return {
    validCount: dates.length,
    minimum: dates[0]?.toISOString() || null,
    maximum: dates.at(-1)?.toISOString() || null,
    dailyTrend: byPeriod('day'),
    weeklyTrend: byPeriod('week'),
    monthlyTrend: byPeriod('month'),
  };
}

function calculateRelationships(rows, columns, columnMetadata) {
  const numericColumns = columnMetadata
    .filter((column) => column.type === 'number' && column.isIdentifier !== true)
    .sort((left, right) => (right.numericStatistics?.count || 0) - (left.numericStatistics?.count || 0)
      || left.name.localeCompare(right.name, 'en'))
    .slice(0, 10);
  const relationships = [];
  for (let leftIndex = 0; leftIndex < numericColumns.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < numericColumns.length; rightIndex += 1) {
      const left = numericColumns[leftIndex];
      const right = numericColumns[rightIndex];
      const leftColumnIndex = columns.indexOf(left.name);
      const rightColumnIndex = columns.indexOf(right.name);
      let count = 0;
      let meanLeft = 0;
      let meanRight = 0;
      let varianceLeft = 0;
      let varianceRight = 0;
      let covariance = 0;
      for (const row of rows) {
        const x = parseNumericValue(rowValue(row, left.name, leftColumnIndex));
        const y = parseNumericValue(rowValue(row, right.name, rightColumnIndex));
        if (x === null || y === null) continue;
        count += 1;
        const deltaLeft = x - meanLeft;
        const deltaRight = y - meanRight;
        meanLeft += deltaLeft / count;
        meanRight += deltaRight / count;
        varianceLeft += deltaLeft * (x - meanLeft);
        varianceRight += deltaRight * (y - meanRight);
        covariance += deltaLeft * (y - meanRight);
      }
      if (count < 3
        || !Number.isFinite(varianceLeft)
        || !Number.isFinite(varianceRight)
        || !Number.isFinite(covariance)
        || varianceLeft <= 0
        || varianceRight <= 0) continue;
      const coefficient = (covariance / Math.sqrt(varianceLeft)) / Math.sqrt(varianceRight);
      if (Number.isFinite(coefficient)) {
        relationships.push({
          left: left.name,
          right: right.name,
          correlation: roundToTwo(Math.max(-1, Math.min(1, coefficient))),
          sampleCount: count,
        });
      }
    }
  }
  return relationships
    .sort((left, right) => Math.abs(right.correlation) - Math.abs(left.correlation)
      || left.left.localeCompare(right.left, 'en')
      || left.right.localeCompare(right.right, 'en'))
    .slice(0, 20);
}

function makeInsights(summary, columnMetadata, relationships) {
  const insights = [];
  for (const column of columnMetadata) {
    if (column.missingCount > 0) {
      insights.push({
        type: 'quality',
        severity: 'warning',
        title: `Missing values in ${column.name}`,
        detail: `${column.missingCount} of ${summary.totalRows} rows (${column.missingPercentage}%) are missing a value. Review how these values should be handled for analyses that require complete observations.`,
        column: column.name,
      });
    }
    for (const relationship of relationships.filter((item) => Math.abs(item.correlation) >= 0.7)) {
      const direction = relationship.correlation > 0 ? 'positive' : 'negative';
      insights.push({
        type: 'relationship',
        severity: 'info',
        title: `Notable ${direction} association`,
        detail: `${relationship.left} and ${relationship.right} have a Pearson correlation of ${relationship.correlation} across ${relationship.sampleCount} paired values. This association does not establish causation.`,
        columns: [relationship.left, relationship.right],
        correlation: relationship.correlation,
        sampleCount: relationship.sampleCount,
      });
    }
    if (column.categoricalSummary?.topValues.length) {
      const [top] = column.categoricalSummary.topValues;
      insights.push({
        type: 'category',
        severity: 'info',
        title: `Most frequent value in ${column.name}`,
        detail: `${top.value} appears ${top.count} times (${top.percentage}% of non-missing values).`,
        column: column.name,
        value: top.value,
        count: top.count,
        percentage: top.percentage,
      });
    }
    if (column.numericStatistics?.count) {
      const statistics = column.numericStatistics;
      insights.push({
        type: 'numeric',
        severity: 'info',
        title: `Numeric range in ${column.name}`,
        detail: `Values range from ${statistics.minimum} to ${statistics.maximum}; median ${statistics.median}, with ${statistics.outlierCount} IQR outliers.`,
        column: column.name,
        minimum: statistics.minimum,
        maximum: statistics.maximum,
        median: statistics.median,
        outlierCount: statistics.outlierCount,
      });
    }
    if (column.dateStatistics?.validCount) {
      insights.push({
        type: 'date',
        severity: 'info',
        title: `Date coverage in ${column.name}`,
        detail: `${column.dateStatistics.validCount} valid dates range from ${column.dateStatistics.minimum} to ${column.dateStatistics.maximum}.`,
        column: column.name,
        minimum: column.dateStatistics.minimum,
        maximum: column.dateStatistics.maximum,
      });
    }
  }
  if (summary.duplicateRowCount > 0) {
    insights.push({
      type: 'quality',
      severity: 'warning',
      title: 'Duplicate records detected',
      detail: `${summary.duplicateRowCount} rows repeat a previous complete record; source rows are preserved. Confirm repeated records are unexpected before removing any.`,
    });
  }
  for (const column of columnMetadata) {
    if (column.invalidValueCount > 0) {
      insights.push({
        type: 'quality',
        severity: 'warning',
        title: `Inconsistent value types in ${column.name}`,
        detail: `${column.invalidValueCount} values do not match the predominant inferred type (${column.type}). Review these values against the intended format; no source schema was provided, so this is not a business-rule validation.`,
        column: column.name,
        count: column.invalidValueCount,
      });
    }
    if (column.numericStatistics?.outlierCount > 0) {
      insights.push({
        type: 'quality',
        severity: 'warning',
        title: `Potential outliers in ${column.name}`,
        detail: `${column.numericStatistics.outlierCount} values fall outside the 1.5×IQR bounds; review them in context before treating them as errors.`,
        column: column.name,
        count: column.numericStatistics.outlierCount,
      });
    }
  }
  if (insights.length === 0) {
    insights.push({
      type: 'limitation',
      severity: 'info',
      title: 'Limited analytical signals',
      detail: 'No non-missing categorical, numeric, date, duplicate, or quality patterns were found to summarize.',
    });
  }
  return insights.slice(0, 100);
}

export function profileDataset({ columns, rows }) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const totalRows = safeRows.length;
  const totalColumns = safeColumns.length;
  const totalCells = totalRows * totalColumns;
  let totalMissingCells = 0;
  const qualityIssues = [];

  const columnMetadata = safeColumns.map((name, columnIndex) => {
    const values = safeRows.map((row) => rowValue(row, name, columnIndex));
    const missingCount = values.filter(isMissingValue).length;
    totalMissingCells += missingCount;
    const typeAnalysis = analyzeColumnType(name, values);
    const dateColumn = looksLikeDateName(name)
      || typeAnalysis.type === 'date'
      || typeAnalysis.detectedTypes.includes('date');
    const invalidDateCount = dateColumn
      ? values.filter((value) => !isMissingValue(value) && !dateValue(value)).length
      : 0;
    const invalidValueCount = Math.max(typeAnalysis.invalidValueCount || 0, invalidDateCount);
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
      invalidValueCount,
      invalidDateCount,
      missingCount,
      missingPercentage: totalRows > 0 ? roundToTwo((missingCount / totalRows) * 100) : 0,
      uniqueCount: uniqueValues.size,
    };

    if (typeAnalysis.detectedTypes.includes('number')) {
      column.numericStatistics = calculateNumericStatistics(values);
    }
    if (typeAnalysis.isIdentifier) {
      const duplicates = analyzeIdentifierDuplicates(safeRows, column, columnIndex);
      column.duplicateIdentifierCount = duplicates.duplicateCount;
      if (duplicates.duplicateCount > 0) {
        qualityIssues.push(qualityIssue(
          'duplicate_identifier',
          name,
          duplicates.duplicateCount,
          duplicates.affectedRows,
          duplicates.affectedRows.map((row) => String(row.value)),
          `This identifier-like column has ${duplicates.duplicateCount} repeated non-empty values.`,
          'Review the affected records against the source system; do not remove or rewrite identifiers automatically.',
        ));
      }
    }
    if (['string', 'boolean', 'empty'].includes(typeAnalysis.type)
      && typeAnalysis.semanticType !== 'text'
      && typeAnalysis.semanticType !== 'identifier') {
      column.categoricalSummary = summarizeCategories(values, typeAnalysis.type);
      const formatting = analyzeFormattingInconsistencies(safeRows, column, columnIndex);
      column.formatInconsistencyCount = formatting.affectedCount;
      if (formatting.affectedCount > 0) {
        qualityIssues.push(qualityIssue(
          'format_inconsistency',
          name,
          formatting.affectedCount,
          formatting.affectedRows,
          formatting.examples,
          'Values with the same case-insensitive, trimmed form have multiple source representations.',
          'Review the examples and choose a canonical category label before standardizing a copy.',
        ));
      }
    }
    if (typeAnalysis.type === 'date') column.dateStatistics = summarizeDates(values);

    if (missingCount > 0) {
      const missing = sampleColumnRows(safeRows, name, columnIndex, isMissingValue);
      qualityIssues.push(qualityIssue(
        'missing_values',
        name,
        missingCount,
        missing.affectedRows,
        missing.examples,
        `${missingCount} of ${totalRows} records have no value in this column.`,
        'Choose a domain-appropriate fill value or retain the missing value; preview a cleaned copy before applying changes.',
      ));
    }
    if (typeAnalysis.type === 'empty' && totalRows > 0) {
      qualityIssues.push(qualityIssue(
        'empty_column',
        name,
        totalRows,
        safeRows.slice(0, 10).map((row) => recordReference(row, null)),
        [],
        'Every record is missing a value in this column.',
        'Confirm whether the column is needed; remove it only from a separately confirmed cleaned copy.',
      ));
    }
    if (invalidValueCount > 0) {
      const invalid = sampleColumnRows(safeRows, name, columnIndex, (value) => {
        if (isMissingValue(value)) return false;
        if (dateColumn && !dateValue(value)) return true;
        return typeAnalysis.expectedType
          ? classifyValue(value) !== typeAnalysis.expectedType
          : false;
      });
      qualityIssues.push(qualityIssue(
        dateColumn && invalidDateCount > 0 ? 'invalid_dates' : 'invalid_types',
        name,
        invalidValueCount,
        invalid.affectedRows,
        invalid.examples,
        dateColumn && invalidDateCount > 0
          ? `${invalidDateCount} non-missing values could not be parsed as dates using supported formats.`
          : `${invalidValueCount} values differ from the predominant inferred type (${typeAnalysis.expectedType || typeAnalysis.type}).`,
        dateColumn && invalidDateCount > 0
          ? 'Review the source date format and correct a separate copy; the source values are preserved.'
          : 'Check the source schema and correct values in a separate copy; inferred types are not business rules.',
      ));
    }
    if (column.numericStatistics?.outlierCount > 0) {
      const { minimum, maximum } = column.numericStatistics.outlierBounds;
      const outliers = sampleColumnRows(safeRows, name, columnIndex, (value) => {
        const numeric = parseNumericValue(value);
        return numeric !== null && (numeric < minimum || numeric > maximum);
      });
      qualityIssues.push(qualityIssue(
        'potential_outliers',
        name,
        column.numericStatistics.outlierCount,
        outliers.affectedRows,
        outliers.examples,
        `${column.numericStatistics.outlierCount} numeric values fall outside the 1.5×IQR bounds; statistical outliers are not necessarily errors.`,
        'Review these values in context; do not remove or cap them without explicit confirmation.',
      ));
    }
    return column;
  });

  const duplicateRows = analyzeDuplicateRows(safeRows, safeColumns);
  const duplicateRowCount = duplicateRows.duplicateRowCount;
  if (duplicateRowCount > 0) {
    qualityIssues.push(qualityIssue(
      'duplicate_rows',
      null,
      duplicateRowCount,
      duplicateRows.affectedRows,
      [],
      `${duplicateRowCount} rows repeat an earlier complete record.`,
      'Confirm these are unintended before removing duplicates from a separately confirmed cleaned copy.',
    ));
  }
  const identifierColumns = columnMetadata.filter((column) => column.isIdentifier);
  const duplicateIdentifierCount = identifierColumns.reduce(
    (highest, column) => Math.max(highest, column.duplicateIdentifierCount || 0),
    0,
  );
  const consistencyEligibleCells = columnMetadata
    .filter((column) => ['string', 'boolean'].includes(column.type)
      && column.semanticType !== 'text'
      && column.semanticType !== 'identifier')
    .reduce((total, column) => total + totalRows - column.missingCount, 0);
  const formatInconsistencyCount = columnMetadata
    .reduce((total, column) => total + (column.formatInconsistencyCount || 0), 0);
  const totalInvalidValues = columnMetadata.reduce((total, column) => total + column.invalidValueCount, 0);
  const mixedTypeColumns = columnMetadata
    .filter((column) => column.type === 'mixed')
    .map(({ name, detectedTypes }) => ({ name, types: detectedTypes }));
  const relationships = calculateRelationships(safeRows, safeColumns, columnMetadata);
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
    totalInvalidValues,
    totalInvalidDateValues: columnMetadata.reduce((total, column) => total + column.invalidDateCount, 0),
    duplicateIdentifierCount,
    identifierColumns: identifierColumns.map(({ name }) => name),
    totalFormatInconsistencies: formatInconsistencyCount,
    totalOutlierValues: columnMetadata.reduce((total, column) => total + (column.numericStatistics?.outlierCount || 0), 0),
    numericalRelationshipCount: relationships.length,
  };
  const insights = makeInsights(summary, columnMetadata, relationships);
  const scoreBreakdown = calculateHealthScore({
    totalCells,
    totalMissingCells,
    totalRows,
    duplicateRowCount,
    duplicateIdentifierCount,
    hasIdentifierColumns: identifierColumns.length > 0,
    meaningfulCells: totalCells - totalMissingCells,
    totalInvalidValues,
    consistencyEligibleCells,
    formatInconsistencyCount,
  });

  return {
    summary,
    columns: columnMetadata,
    healthScore: scoreBreakdown.score,
    scoreBreakdown,
    insights,
    relationships,
    qualityIssues,
  };
}
