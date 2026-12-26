import Dataset from '../models/Dataset.js';
import DatasetRow from '../models/DatasetRow.js';
import { matchQuestion } from './questionMatcher.js';
import {
  createFilterPredicate,
  isFilterSpecActive,
  validateFilterSpecForDataset,
} from './filterEngine.js';
import { loadQueryContext } from './datasetQuery.service.js';

const NUMERIC_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

const OPERATION_LABELS = {
  highestCategory: 'Highest category total',
  lowestCategory: 'Lowest category total',
  total: 'Metric total',
  average: 'Metric average',
  topCategories: 'Top five category totals',
  lowestPeriod: 'Lowest period total',
};

function isMissing(value) {
  return value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '');
}

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !NUMERIC_PATTERN.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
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

function dateValue(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  if (iso) {
    const [, year, month, day] = iso.map(Number);
    if (!validDateParts(year, month, day) || !Number.isFinite(Date.parse(text))) return null;
    return new Date(Date.parse(text));
  }

  const yearFirst = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (yearFirst) {
    const [, year, month, day] = yearFirst.map(Number);
    if (!validDateParts(year, month, day)) return null;
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    return date;
  }

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) {
    const [, first, second, year] = slash.map(Number);
    const month = first > 12 ? second : first;
    const day = first > 12 ? first : second;
    if (!validDateParts(year, month, day)) return null;
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    return date;
  }

  const milliseconds = Date.parse(text);
  return Number.isFinite(milliseconds) ? new Date(milliseconds) : null;
}

function periodKey(date, period) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  if (period === 'year') return year;
  if (period === 'month') return `${year}-${month}`;
  return `${year}-${month}-${day}`;
}

function addFinite(total, value) {
  const next = total + value;
  if (!Number.isFinite(next)) {
    const error = new Error('The calculation exceeds the supported numeric range.');
    error.statusCode = 422;
    throw error;
  }
  return next;
}

function formatNumber(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function emptyCounts() {
  return {
    rowsConsidered: 0,
    rowsIncluded: 0,
    validMetricValues: 0,
    missingMetricValuesExcluded: 0,
    invalidMetricValuesExcluded: 0,
    missingCategoryValuesExcluded: 0,
    missingDateValuesExcluded: 0,
    invalidDateValuesExcluded: 0,
  };
}

function categoryOrder(left, right) {
  return left.localeCompare(right, 'en');
}

function summarizeCategories(groups) {
  return [...groups.entries()]
    .map(([category, group]) => ({ category, total: group.total }))
    .sort((left, right) => right.total - left.total || categoryOrder(left.category, right.category));
}

function resultAnswer(intent, result) {
  const metric = intent.metricColumn;
  if (intent.operation === 'total') {
    return result === null
      ? `No valid numeric values were found for ${metric}.`
      : `The total ${metric} is ${formatNumber(result)}.`;
  }
  if (intent.operation === 'average') {
    return result === null
      ? `No valid numeric values were found to calculate the average ${metric}.`
      : `The average ${metric} is ${formatNumber(result)}.`;
  }
  if (intent.operation === 'lowestPeriod') {
    if (result.length === 0) return `No valid dated ${metric} values were found.`;
    const minimum = result[0].total;
    return `The lowest ${metric} total by ${intent.period} is ${formatNumber(minimum)} in ${result.map((item) => item.period).join(', ')}.`;
  }
  if (intent.operation === 'topCategories') {
    if (result.length === 0) return `No categories with valid ${metric} values were found.`;
    return `Top ${result.length} ${intent.categoryColumn} by total ${metric}: ${result.map((item) => `${item.category} (${formatNumber(item.total)})`).join(', ')}.`;
  }
  if (result.length === 0) return `No categories with valid ${metric} values were found.`;
  const adjective = intent.operation === 'highestCategory' ? 'highest' : 'lowest';
  return result.length === 1
    ? `${result[0].category} has the ${adjective} total ${metric}: ${formatNumber(result[0].total)}.`
    : `Categories tied for the ${adjective} total ${metric} (${formatNumber(result[0].total)}): ${result.map((item) => item.category).join(', ')}.`;
}

export async function calculateAnalysis({ question, intent, rows }) {
  const counts = emptyCounts();
  const categoryGroups = new Map();
  const periodGroups = new Map();
  let total = 0;
  let average = 0;

  const specialOperations = new Set([
    'countRecords', 'findRecords', 'findValue', 'recordField', 'filterNumeric',
    'filterCategory', 'filterDate', 'missingCount', 'datasetSummary',
    'minimum', 'maximum', 'compareCategories',
  ]);
  if (specialOperations.has(intent.operation)) {
    const matches = [];
    let rowCount = 0;
    for await (const document of rows) {
      rowCount += 1;
      counts.rowsConsidered += 1;
      const row = document.rowData || document;

      if (intent.operation === 'countRecords') continue;
      if (intent.operation === 'datasetSummary') continue;
      if (intent.operation === 'minimum' || intent.operation === 'maximum') {
        const metric = numericValue(row[intent.metricColumn]);
        if (metric !== null) matches.push({ value: metric });
        continue;
      }
      if (intent.operation === 'compareCategories') {
        const category = row[intent.categoryColumn];
        const metric = numericValue(row[intent.metricColumn]);
        if (!isMissing(category) && metric !== null) {
          const key = String(category).trim();
          const existing = matches.find((item) => item.category === key);
          if (existing) existing.total += metric;
          else matches.push({ category: key, total: metric });
        }
        continue;
      }
      if (intent.operation === 'findRecords') {
        const term = String(intent.searchTerm || '').trim().toLocaleLowerCase('en-US');
        const found = Object.values(row).some((value) =>
          !isMissing(value) && String(value).trim().toLocaleLowerCase('en-US').includes(term));
        if (found) matches.push(row);
        continue;
      }
      if (intent.operation === 'findValue') {
        const term = String(intent.searchTerm || '').trim().toLocaleLowerCase('en-US');
        const identityValues = Object.entries(row).filter(([key]) => /name|member|policy|customer|id|la/i.test(key));
        const identityMatch = identityValues.some(([, value]) =>
          !isMissing(value) && String(value).trim().toLocaleLowerCase('en-US').includes(term));
        if (identityMatch) matches.push(row);
        continue;
      }
      if (intent.operation === 'filterNumeric') {
        const metric = numericValue(row[intent.metricColumn]);
        if (metric !== null && (intent.operator === 'gt' ? metric > intent.threshold : metric < intent.threshold)) matches.push(row);
        continue;
      }
      if (intent.operation === 'filterCategory') {
        const category = row[intent.categoryColumn];
        if (!isMissing(category) && String(category).trim().toLocaleLowerCase('en-US').includes(String(intent.value).trim().toLocaleLowerCase('en-US'))) matches.push(row);
        continue;
      }
      if (intent.operation === 'filterDate') {
        const date = dateValue(row[intent.dateColumn]);
        const target = dateValue(intent.value);
        if (date && target && (intent.operator === 'before' ? date < target : date > target)) matches.push(row);
        continue;
      }
      if (intent.operation === 'missingCount') {
        if (isMissing(row[intent.column])) counts.missingMetricValuesExcluded += 1;
      }
    }

    counts.rowsIncluded = intent.operation === 'missingCount'
      ? counts.missingMetricValuesExcluded
      : matches.length;
    let result;
    let answer;
    if (intent.operation === 'countRecords') {
      result = rowCount;
      answer = `This dataset contains ${rowCount.toLocaleString('en-US')} records.`;
    } else if (intent.operation === 'datasetSummary') {
      result = { rowCount };
      answer = `The complete dataset contains ${rowCount.toLocaleString('en-US')} records and ${Object.keys(rows?.model?.schema?.paths || {}).length || ''} available fields shown by the dataset profile.`.replace(' and  available fields', '');
    } else if (intent.operation === 'missingCount') {
      result = counts.missingMetricValuesExcluded;
      answer = `${counts.missingMetricValuesExcluded.toLocaleString('en-US')} records have a missing ${intent.column}.`;
    } else if (intent.operation === 'findValue') {
      const values = [...new Set(matches.map((row) => row[intent.identifierColumn]).filter((value) => !isMissing(value)).map(String))];
      result = values;
      answer = values.length
        ? `The ${intent.identifierColumn} for "${intent.searchTerm}" is ${values.join(', ')}.`
        : `No matching record was found for "${intent.searchTerm}".`;
    } else if (intent.operation === 'recordField') {
      const value = intent.record?.[intent.fieldColumn];
      result = isMissing(value) ? null : value;
      answer = isMissing(value)
        ? `The selected record has no available value for ${intent.fieldColumn}.`
        : `The ${intent.fieldColumn} is ${String(value)}.`;
    } else if (intent.operation === 'minimum' || intent.operation === 'maximum') {
      const values = matches.map((item) => item.value);
      result = values.length ? (intent.operation === 'minimum' ? Math.min(...values) : Math.max(...values)) : null;
      answer = result === null
        ? `No valid numeric values were found for ${intent.metricColumn}.`
        : `The ${intent.operation === 'minimum' ? 'minimum' : 'maximum'} ${intent.metricColumn} is ${formatNumber(result)}.`;
    } else if (intent.operation === 'compareCategories') {
      result = matches.sort((left, right) => right.total - left.total || categoryOrder(left.category, right.category));
      answer = result.length
        ? `Comparison of ${intent.metricColumn} across ${intent.categoryColumn}: ${result.map((item) => `${item.category} (${formatNumber(item.total)})`).join(', ')}.`
        : `No comparable ${intent.metricColumn} values were found.`;
    } else {
      result = matches;
      answer = matches.length
        ? `Found ${matches.length.toLocaleString('en-US')} matching record${matches.length === 1 ? '' : 's'} in this dataset.`
        : 'No matching records were found.';
    }

    const operationLabel = {
      countRecords: 'Record count',
      findRecords: 'Individual record retrieval',
      findValue: 'Identifier lookup',
      recordField: 'Selected-record field lookup',
      filterNumeric: 'Numeric filtering',
      filterCategory: 'Categorical filtering',
      filterDate: 'Date filtering',
      missingCount: 'Missing-value count',
      datasetSummary: 'Dataset summary',
      minimum: 'Minimum value',
      maximum: 'Maximum value',
      compareCategories: 'Category comparison',
    }[intent.operation];
    const description = {
      countRecords: 'Count every stored row in the authenticated dataset.',
      findRecords: `Search stored record values for "${intent.searchTerm}".`,
      findValue: `Match identity fields for "${intent.searchTerm}" and read ${intent.identifierColumn}.`,
      recordField: `Read ${intent.fieldColumn} from the most recently selected matching record.`,
      filterNumeric: `Keep rows where ${intent.metricColumn} is ${intent.operator === 'gt' ? 'greater than' : 'less than'} ${intent.threshold}.`,
      filterCategory: `Keep rows where ${intent.categoryColumn} contains "${intent.value}".`,
      filterDate: `Keep rows where ${intent.dateColumn} is ${intent.operator} ${intent.value}.`,
      missingCount: `Count rows with null, undefined, or whitespace-only values in ${intent.column}.`,
      datasetSummary: 'Count the stored rows and use the saved dataset profile.',
      minimum: `Find the minimum valid numeric value in ${intent.metricColumn}.`,
      maximum: `Find the maximum valid numeric value in ${intent.metricColumn}.`,
      compareCategories: `Sum ${intent.metricColumn} for every value in ${intent.categoryColumn}.`,
    }[intent.operation];

    return {
      question,
      answer,
      selectedRecord: (intent.operation === 'findRecords' && matches.length === 1) ? matches[0] : null,
      operation: operationLabel,
      columnsUsed: [intent.identifierColumn, intent.metricColumn, intent.categoryColumn, intent.column].filter(Boolean),
      rowCount,
      calculation: {
        description,
        operation: intent.operation,
        groupingColumn: intent.categoryColumn || null,
        metricColumn: intent.metricColumn || null,
        dateColumn: null,
        period: null,
        ...counts,
      },
      result,
    };
  }

  for await (const document of rows) {
    counts.rowsConsidered += 1;
    const row = document.rowData || document;
    const rawMetric = row[intent.metricColumn];
    const missingMetric = isMissing(rawMetric);
    const metric = missingMetric ? null : numericValue(rawMetric);

    if (missingMetric) counts.missingMetricValuesExcluded += 1;
    else if (metric === null) counts.invalidMetricValuesExcluded += 1;
    else {
      counts.validMetricValues += 1;
      if (intent.operation === 'total') {
        total = addFinite(total, metric);
      } else if (intent.operation === 'average') {
        average = average * ((counts.validMetricValues - 1) / counts.validMetricValues)
          + metric / counts.validMetricValues;
        if (!Number.isFinite(average)) {
          const error = new Error('The average exceeds the supported numeric range.');
          error.statusCode = 422;
          throw error;
        }
      }
    }

    if (intent.operation === 'total' || intent.operation === 'average') {
      if (metric !== null) counts.rowsIncluded += 1;
      continue;
    }

    if (intent.categoryColumn) {
      const rawCategory = row[intent.categoryColumn];
      if (isMissing(rawCategory)) {
        counts.missingCategoryValuesExcluded += 1;
        continue;
      }
      if (metric === null) continue;

      const category = String(rawCategory);
      const group = categoryGroups.get(category) || { total: 0 };
      group.total = addFinite(group.total, metric);
      categoryGroups.set(category, group);
      counts.rowsIncluded += 1;
      continue;
    }

    const rawDate = row[intent.dateColumn];
    if (isMissing(rawDate)) {
      counts.missingDateValuesExcluded += 1;
      continue;
    }
    const date = dateValue(rawDate);
    if (!date) {
      counts.invalidDateValuesExcluded += 1;
      continue;
    }
    if (metric === null) continue;

    const key = periodKey(date, intent.period);
    periodGroups.set(key, addFinite(periodGroups.get(key) || 0, metric));
    counts.rowsIncluded += 1;
  }

  let result;
  if (intent.operation === 'total') {
    result = counts.validMetricValues > 0 ? total : null;
  } else if (intent.operation === 'average') {
    result = counts.validMetricValues > 0 ? average : null;
  } else if (intent.operation === 'topCategories') {
    result = summarizeCategories(categoryGroups).slice(0, 5);
  } else if (intent.operation === 'lowestPeriod') {
    const periods = [...periodGroups.entries()]
      .map(([period, periodTotal]) => ({ period, total: periodTotal }))
      .sort((left, right) => left.period.localeCompare(right.period));
    if (periods.length === 0) result = [];
    else {
      const minimum = periods.reduce(
        (current, period) => Math.min(current, period.total),
        Number.POSITIVE_INFINITY,
      );
      result = periods.filter((period) => period.total === minimum);
    }
  } else {
    const categories = summarizeCategories(categoryGroups);
    if (categories.length === 0) result = [];
    else {
      const target = intent.operation === 'highestCategory'
        ? categories[0].total
        : categories[categories.length - 1].total;
      result = categories.filter((category) => category.total === target);
    }
  }

  const columnsUsed = [
    intent.categoryColumn,
    intent.metricColumn,
    intent.dateColumn,
  ].filter(Boolean);
  const operationDescription = {
    highestCategory: `Group by ${intent.categoryColumn}, sum valid ${intent.metricColumn} values, and return every maximum tie.`,
    lowestCategory: `Group by ${intent.categoryColumn}, sum valid ${intent.metricColumn} values, and return every minimum tie.`,
    total: `Sum all valid numeric values in ${intent.metricColumn}.`,
    average: `Calculate the arithmetic mean of valid numeric values in ${intent.metricColumn}.`,
    topCategories: `Group by ${intent.categoryColumn}, sum valid ${intent.metricColumn} values, and return up to five groups in descending order.`,
    lowestPeriod: `Group valid ${intent.metricColumn} values by ${intent.period} in ${intent.dateColumn}, then return every period tied for the minimum.`,
  }[intent.operation];

  return {
    question,
    answer: resultAnswer(intent, result),
    operation: OPERATION_LABELS[intent.operation],
    columnsUsed,
    rowCount: counts.rowsConsidered,
    calculation: {
      description: operationDescription,
      operation: intent.operation,
      groupingColumn: intent.categoryColumn || null,
      metricColumn: intent.metricColumn,
      dateColumn: intent.dateColumn || null,
      period: intent.period || null,
      ...counts,
    },
    result,
  };
}

export async function answerDatasetQuestion({ ownerId, datasetId, question, context = [], filters = null, sheetId = null }) {
  const queryContext = await loadQueryContext({ ownerId, datasetId, sheetId });
  if (!queryContext) return null;
  const dataset = queryContext.dataset;
  if (!dataset.profiledAt || !Array.isArray(dataset.columnMetadata)) {
    const error = new Error('Dataset profile is unavailable. Run profiling before asking questions.');
    error.statusCode = 409;
    throw error;
  }

  const spec = validateFilterSpecForDataset(
    filters || { logic: 'and', conditions: [] },
    queryContext.columnTypes,
  );
  const predicate = createFilterPredicate({ columnTypes: queryContext.columnTypes, spec });
  const filtered = isFilterSpecActive(spec);
  const intent = matchQuestion(question, dataset, context);
  const cursor = DatasetRow.find({ datasetId: dataset._id, ...queryContext.sheetFilter })
    .select('rowData')
    .sort({ rowIndex: 1 })
    .lean()
    .cursor();
  let filteredOut = 0;
  const rows = {
    model: cursor.model,
    async *[Symbol.asyncIterator]() {
      for await (const document of cursor) {
        if (filtered && !predicate(document.rowData || {})) {
          filteredOut += 1;
          continue;
        }
        yield document;
      }
    },
  };
  const result = await calculateAnalysis({ question, intent, rows });
  if (filtered) {
    result.calculation.filtered = true;
    result.calculation.filteredOutCount = filteredOut;
    result.calculation.totalRowsScanned = result.rowCount + filteredOut;
    result.scope = {
      filtered: true,
      includedRows: result.rowCount,
      filteredOutCount: filteredOut,
    };
  }
  return result;
}
