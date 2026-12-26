import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { parseDateValue } from '../utils/date.js';
import { resolveSheetFilter } from './datasetQuery.service.js';
import {
  createFilterPredicate,
  describeFilterSpec,
  isFilterSpecActive,
  resolveColumnTypes,
  validateFilterSpecForDataset,
} from './filterEngine.js';

const FILTER_VALUE_LIMIT = 100;
const CATEGORY_CHART_LIMIT = 10;

function requestError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isMissing(value) {
  return value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '');
}

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function categoryValue(value, type) {
  if (isMissing(value)) return null;
  const text = String(value);
  return type === 'boolean' ? text.trim().toLowerCase() : text;
}

function isDateValue(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  if (iso) {
    const [, year, month, day] = iso.map(Number);
    if (!validDateParts(year, month, day) || !Number.isFinite(Date.parse(text))) return false;
    return true;
  }

  const yearFirst = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (yearFirst) {
    const [, year, month, day] = yearFirst.map(Number);
    return validDateParts(year, month, day);
  }

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) {
    const [, first, second, year] = slash.map(Number);
    return first > 12
      ? validDateParts(year, second, first)
      : validDateParts(year, first, second);
  }
  return Number.isFinite(Date.parse(text));
}

function validDateParts(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function dateValue(value, dayFirst = false) {
  return parseDateValue(value, { allowSerial: true, dayFirst });
}

function datePeriod(date, period) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  if (period === 'year') return year;
  if (period === 'month') return `${year}-${month}`;
  return `${year}-${month}-${day}`;
}

function sortableCategoryCounts(counts) {
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'en'));
}

function chartCategories(counts) {
  const sorted = sortableCategoryCounts(counts);
  if (sorted.length <= CATEGORY_CHART_LIMIT) return sorted;
  const visible = sorted.slice(0, CATEGORY_CHART_LIMIT - 1);
  const otherCount = sorted.slice(CATEGORY_CHART_LIMIT - 1)
    .reduce((total, category) => total + category.count, 0);
  return [...visible, { value: 'Other', count: otherCount }];
}

function chooseMetric(columns) {
  return columns
    .filter((column) => column.type === 'number' && column.isIdentifier !== true)
    .sort((left, right) =>
      (right.numericStatistics?.count || 0) - (left.numericStatistics?.count || 0)
      || left.name.localeCompare(right.name, 'en'))[0]?.name || null;
}

function chooseCategory(columns) {
  return columns
    .filter((column) => ['string', 'boolean'].includes(column.type)
      && column.semanticType !== 'text'
      && column.uniqueCount > 0)
    .filter((column) => column.isIdentifier !== true)
    .sort((left, right) =>
      Math.abs((left.uniqueCount || 0) - 8) - Math.abs((right.uniqueCount || 0) - 8)
      || (right.uniqueCount || 0) - (left.uniqueCount || 0)
      || left.name.localeCompare(right.name, 'en'))[0]?.name || null;
}

function chooseDate(columns) {
  return columns
    .filter((column) => column.type === 'date' && column.uniqueCount > 0)
    .sort((left, right) =>
      (right.uniqueCount || 0) - (left.uniqueCount || 0)
      || left.name.localeCompare(right.name, 'en'))[0]?.name || null;
}

function chooseComparisonMetric(columns, metric) {
  return columns
    .filter((column) => column.type === 'number' && column.isIdentifier !== true && column.name !== metric)
    .sort((left, right) =>
      (right.numericStatistics?.count || 0) - (left.numericStatistics?.count || 0)
      || left.name.localeCompare(right.name, 'en'))[0]?.name || null;
}

function validateSelection(dataset, query) {
  const columns = Array.isArray(dataset.columnMetadata) ? dataset.columnMetadata : [];
  const metricOptions = columns.filter((column) => column.type === 'number' && column.isIdentifier !== true);
  const categoryOptions = columns.filter((column) =>
    ['string', 'boolean'].includes(column.type)
      && column.semanticType !== 'text'
      && column.uniqueCount > 0 && column.isIdentifier !== true);
  const dateOptions = columns.filter((column) => column.type === 'date' && column.uniqueCount > 0);

  const metric = query.metric === 'none' ? null : query.metric ?? chooseMetric(columns);
  const category = query.category === 'none' ? null : query.category ?? chooseCategory(columns);
  const dateColumn = query.dateColumn === 'none' ? null : query.dateColumn ?? chooseDate(columns);
  const period = query.period ?? 'month';

  if (metric && !metricOptions.some((column) => column.name === metric)) {
    throw requestError('Selected metric must be a profiled numeric, non-identifier column.');
  }
  if (category && !categoryOptions.some((column) => column.name === category)) {
    throw requestError('Selected category must be a profiled string or boolean column with usable values.');
  }
  if (dateColumn && !dateOptions.some((column) => column.name === dateColumn)) {
    throw requestError('Selected date column must be a profiled date column with usable values.');
  }
  if (query.filterValue !== undefined && !category) {
    throw requestError('Select a category column before applying a category filter.');
  }
  if ((query.startDate || query.endDate) && !dateColumn) {
    throw requestError('Select a date column before applying a date range.');
  }
  if (query.startDate && query.endDate && query.startDate > query.endDate) {
    throw requestError('Start date must be on or before end date.');
  }

  return {
    metric,
    category,
    dateColumn,
    period,
    filterValue: query.filterValue,
    metricOptions: metricOptions.map(({ name }) => name),
    categoryOptions: categoryOptions.map(({ name }) => name),
    dateOptions: dateOptions.map(({ name }) => name),
    categoryType: categoryOptions.find((column) => column.name === category)?.type || null,
    startDate: query.startDate,
    endDate: query.endDate,
  };
}

export async function buildVisualIqDashboard({ ownerId, datasetId, query = {}, filters = null, sheetId = null }) {
  const dataset = await Dataset.findOne({ _id: datasetId, ownerId })
    .select('name originalFileName rowCount columns status healthScore profiledAt columnMetadata')
    .lean();
  if (!dataset) return null;

  const sheetFilter = await resolveSheetFilter({ ownerId, datasetId: dataset._id, sheetId });
  if (!sheetFilter) return null;

  const dayFirst = dataset.dateFormat === 'day-first';
  if (!dataset.profiledAt || !Array.isArray(dataset.columnMetadata)) {
    throw requestError('Dataset profile is unavailable. Run profiling before opening VisualIQ.', 409);
  }

  const selected = validateSelection(dataset, query);
  const columnMetadata = dataset.columnMetadata;
  const columnTypes = resolveColumnTypes(dataset);
  const filterSpec = validateFilterSpecForDataset(filters || { logic: 'and', conditions: [] }, columnTypes);
  const filterPredicate = createFilterPredicate({ columnTypes, spec: filterSpec });
  const structuredFiltersActive = isFilterSpecActive(filterSpec);
  const categoryType = selected.categoryType;
  const comparisonMetric = selected.metric ? chooseComparisonMetric(columnMetadata, selected.metric) : null;
  const categoryCounts = new Map();
  const categoryMetricGroups = new Map();
  const filterValue = selected.filterValue;
  const trendSums = new Map();
  let includedRecordCount = 0;
  let dateRangeExcludedCount = 0;
  let filterExcludedCount = 0;
  let filteredMetricMin = Infinity;
  let filteredMetricMax = -Infinity;
  let metricValueCount = 0;
  let total = 0;
  let totalIsFinite = true;
  let average = 0;
  let topCategory = null;
  const filterOptions = new Map();
  const scatterPoints = [];
  const scatterStride = Math.max(1, Math.ceil(dataset.rowCount / 200));

  const rowCursor = DatasetRow.find({ datasetId: dataset._id, ...sheetFilter })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor();

  for await (const document of rowCursor) {
    const row = document.rowData || {};
    if (selected.startDate || selected.endDate) {
      const rowDate = dateValue(row[selected.dateColumn], dayFirst);
      const start = selected.startDate ? Date.parse(`${selected.startDate}T00:00:00.000Z`) : -Infinity;
      const end = selected.endDate ? Date.parse(`${selected.endDate}T23:59:59.999Z`) : Infinity;
      if (!rowDate || rowDate.getTime() < start || rowDate.getTime() > end) {
        dateRangeExcludedCount += 1;
        continue;
      }
    }
    if (structuredFiltersActive && !filterPredicate(row)) {
      filterExcludedCount += 1;
      continue;
    }
    const rowCategory = selected.category
      ? categoryValue(row[selected.category], categoryType)
      : null;
    if (rowCategory !== null) {
      filterOptions.set(rowCategory, (filterOptions.get(rowCategory) || 0) + 1);
    }
    if (filterValue !== undefined && rowCategory !== filterValue) continue;

    includedRecordCount += 1;
    if (rowCategory !== null) {
      categoryCounts.set(rowCategory, (categoryCounts.get(rowCategory) || 0) + 1);
    }

    const numeric = selected.metric ? numericValue(row[selected.metric]) : null;
    if (numeric !== null) {
      metricValueCount += 1;
      filteredMetricMin = Math.min(filteredMetricMin, numeric);
      filteredMetricMax = Math.max(filteredMetricMax, numeric);
      if (totalIsFinite) {
        const nextTotal = total + numeric;
        if (Number.isFinite(nextTotal)) total = nextTotal;
        else totalIsFinite = false;
      }
      average = average * ((metricValueCount - 1) / metricValueCount) + numeric / metricValueCount;
    }

    if (selected.metric && selected.dateColumn) {
      const parsedDate = dateValue(row[selected.dateColumn], dayFirst);
      if (parsedDate && numeric !== null) {
        const key = datePeriod(parsedDate, selected.period);
        const previousSum = trendSums.has(key) ? trendSums.get(key) : 0;
        if (previousSum === null) continue;
        const nextSum = previousSum + numeric;
        trendSums.set(key, Number.isFinite(nextSum) ? nextSum : null);
      }
    }
    if (rowCategory !== null && numeric !== null) {
      const group = categoryMetricGroups.get(rowCategory) || { sum: 0, count: 0, sumIsFinite: true };
      group.count += 1;
      if (group.sumIsFinite) {
        const nextSum = group.sum + numeric;
        if (Number.isFinite(nextSum)) group.sum = nextSum;
        else group.sumIsFinite = false;
      }
      categoryMetricGroups.set(rowCategory, group);
    }
    if (comparisonMetric && numeric !== null) {
      const comparisonValue = numericValue(row[comparisonMetric]);
      if (comparisonValue !== null && ((includedRecordCount - 1) % scatterStride === 0)) {
        scatterPoints.push({ x: numeric, y: comparisonValue });
      }
    }
  }

  const sortedCategories = sortableCategoryCounts(categoryCounts);
  topCategory = sortedCategories[0] || null;
  const categoryBreakdown = chartCategories(categoryCounts);
  const categoryMetricBreakdown = [...categoryMetricGroups.entries()]
    .map(([value, group]) => ({
      value,
      sum: group.sumIsFinite ? group.sum : null,
      count: group.count,
    }))
    .sort((left, right) => (right.sum ?? -Infinity) - (left.sum ?? -Infinity)
      || left.value.localeCompare(right.value, 'en'))
    .slice(0, CATEGORY_CHART_LIMIT);
  const timeTrend = [...trendSums.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([period, sum]) => ({ period, sum }));
  const availableFilterValues = sortableCategoryCounts(filterOptions)
    .slice(0, FILTER_VALUE_LIMIT)
    .map(({ value, count }) => ({ value, count }));

  return {
    dataset: {
      id: dataset._id.toString(),
      name: dataset.name,
      originalFileName: dataset.originalFileName,
      columns: dataset.columns,
      rowCount: dataset.rowCount,
      columnCount: dataset.columns.length,
      healthScore: dataset.healthScore,
      profiledAt: dataset.profiledAt,
    },
    selectedColumns: {
      metric: selected.metric,
      category: selected.category,
      dateColumn: selected.dateColumn,
      period: selected.period,
      startDate: selected.startDate || null,
      endDate: selected.endDate || null,
      dateRangeExcludedCount,
      dateRangeApplied: Boolean(selected.startDate || selected.endDate),
      metricOptions: selected.metricOptions,
      categoryOptions: selected.categoryOptions,
      dateOptions: selected.dateOptions,
    },
    kpis: {
      total: metricValueCount > 0 && totalIsFinite ? total : null,
      metricName: selected.metric,
      recordCount: includedRecordCount,
      totalDatasetRows: dataset.rowCount,
      average: metricValueCount > 0 && Number.isFinite(average) ? average : null,
      metricValueCount,
      topCategory,
    },
    categoryBreakdown,
    categoryBreakdownTitle: selected.category ? `${selected.category} record count` : null,
    categoryMetricBreakdown,
    categoryMetricBreakdownTitle: selected.category && selected.metric
      ? `${selected.metric} by ${selected.category}`
      : null,
    metricDistribution: columnMetadata.find((column) => column.name === selected.metric)
      ?.numericStatistics?.distribution || [],
    scatterComparison: comparisonMetric ? {
      xName: selected.metric,
      yName: comparisonMetric,
      points: scatterPoints,
      pointsSampled: scatterStride > 1,
    } : null,
    timeTrend,
    timeTrendTitle: selected.metric && selected.dateColumn
      ? `${selected.metric} by ${selected.period}`
      : null,
    filters: {
      category: selected.category,
      value: filterValue ?? null,
      availableValues: availableFilterValues,
      availableValuesTruncated: filterOptions.size > FILTER_VALUE_LIMIT,
    },
    filterState: {
      active: structuredFiltersActive,
      spec: filterSpec,
      summary: describeFilterSpec(filterSpec, columnTypes),
    },
    scope: {
      filtered: structuredFiltersActive
        || Boolean(selected.startDate || selected.endDate)
        || filterValue !== undefined,
      totalRows: dataset.rowCount,
      filteredRows: includedRecordCount,
      excludedRows: Math.max(0, dataset.rowCount - includedRecordCount),
      filterExcludedCount,
      dateRangeExcludedCount,
      filterSummary: describeFilterSpec(filterSpec, columnTypes),
    },
    statistics: {
      filtered: {
        rowCount: includedRecordCount,
        metricName: selected.metric,
        total: metricValueCount > 0 && totalIsFinite ? total : null,
        average: metricValueCount > 0 && Number.isFinite(average) ? average : null,
        minimum: filteredMetricMin === Infinity ? null : filteredMetricMin,
        maximum: filteredMetricMax === -Infinity ? null : filteredMetricMax,
        validMetricValues: metricValueCount,
      },
      complete: {
        rowCount: dataset.rowCount,
        metricName: selected.metric,
        total: columnMetadata.find((column) => column.name === selected.metric)
          ?.numericStatistics?.sum ?? null,
        average: columnMetadata.find((column) => column.name === selected.metric)
          ?.numericStatistics?.mean ?? null,
        minimum: columnMetadata.find((column) => column.name === selected.metric)
          ?.numericStatistics?.minimum ?? null,
        maximum: columnMetadata.find((column) => column.name === selected.metric)
          ?.numericStatistics?.maximum ?? null,
        validMetricValues: columnMetadata.find((column) => column.name === selected.metric)
          ?.numericStatistics?.count ?? 0,
      },
    },
    emptyStates: {
      metric: selected.metric ? null : 'No eligible numeric metric column is available.',
      category: selected.category ? null : 'No eligible string or boolean category column is available.',
      timeTrend: selected.dateColumn
        ? selected.metric ? null : 'Select a numeric metric to calculate a time trend.'
        : 'No valid date column is available for a time trend.',
    },
  };
}
