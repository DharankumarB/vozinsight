export const SUPPORTED_QUESTION_PATTERNS = [
  'Which {category} has the highest {metric}?',
  'Which {category} has the lowest {metric}?',
  'What is the total {metric}?',
  'What is the average {metric}?',
  'What are the top 5 {category} by {metric}?',
  'Which {day|month|year} had the lowest {metric}?',
  'How many members are in this dataset?',
  'Find all records belonging to {name}.',
  'What is the {identifier} of {name}?',
  'Show members where {numeric column} is above {number}.',
  'Show members with {categorical value} in {categorical column}.',
  'How many records have missing {date column}?',
  'Summarize the complete dataset.',
];

const QUESTION_PATTERNS = [
  {
    operation: 'topCategories',
    expression: /^what are the top 5 (.+?) by (.+?)\?$/i,
  },
  {
    operation: 'highestCategory',
    expression: /^which (.+?) has the highest (.+?)\?$/i,
  },
  {
    operation: 'lowestCategory',
    expression: /^which (.+?) has the lowest (.+?)\?$/i,
  },
  {
    operation: 'total',
    expression: /^what is the total (.+?)\?$/i,
  },
  {
    operation: 'average',
    expression: /^what is the average (.+?)\?$/i,
  },
  {
    operation: 'lowestPeriod',
    expression: /^which (day|month|year) had the lowest (.+?)\?$/i,
  },
];

function requestError(message, details) {
  const error = new Error(message);
  error.statusCode = 400;
  if (details) error.details = details;
  return error;
}

export function normalizeQuestion(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeColumnName(value) {
  return normalizeQuestion(value).toLocaleLowerCase('en-US');
}

function resolveColumn(name, dataset, expectedTypes, role) {
  const matches = dataset.columns.filter(
    (column) => normalizeColumnName(column) === normalizeColumnName(name),
  );
  if (matches.length === 0) {
    throw requestError(`Column "${name}" was not found in this dataset.`);
  }
  if (matches.length > 1) {
    throw requestError(`Column "${name}" is ambiguous; column names must match uniquely, ignoring case.`);
  }

  const columnName = matches[0];
  const metadataMatches = dataset.columnMetadata.filter((column) => column.name === columnName);
  if (metadataMatches.length !== 1) {
    throw requestError(`Column "${columnName}" does not have usable profile metadata.`);
  }

  const metadata = metadataMatches[0];
  if (!expectedTypes.includes(metadata.type)) {
    const expected = role === 'metric' ? 'numeric' : 'categorical (string or boolean)';
    throw requestError(`Column "${columnName}" must be a ${expected} column.`);
  }
  if (role === 'category' && metadata.semanticType === 'text') {
    throw requestError(`Column "${columnName}" is long-form text and cannot be used as a category in this calculation.`);
  }
  return columnName;
}

export function matchQuestion(question, dataset) {
  const normalized = normalizeQuestion(question);
  let match;

  match = /^how many (?:members|records|rows)(?: are in this (?:dataset|data))?\??$/i.exec(normalized);
  if (match) return { operation: 'countRecords' };

  match = /^find\s+(?:all\s+)?(?:records?\s+(?:belonging\s+)?(?:to\s+)?)?(.+?)\??$/i.exec(normalized);
  if (match) {
    return { operation: 'findRecords', searchTerm: match[1].replace(/^records?\s+(?:belonging\s+)?(?:to\s+)?/i, '').trim() };
  }

  match = /^what is the (.+?) (?:of|for) (.+?)\??$/i.exec(normalized);
  if (match) {
    const identifier = dataset.columns.find((column) => normalizeColumnName(column) === normalizeColumnName(match[1]));
    if (!identifier) throw requestError(`Column "${match[1]}" was not found in this dataset.`);
    return { operation: 'findValue', identifierColumn: identifier, searchTerm: match[2].trim() };
  }

  match = /^show (?:all )?members (?:where|whose|with) (.+?) (?:is )?(above|below|over|under) ([+-]?(?:\d+(?:\.\d*)?|\.\d+))\??$/i.exec(normalized);
  if (match) {
    const column = resolveColumn(match[1], dataset, ['number'], 'metric');
    return { operation: 'filterNumeric', metricColumn: column, operator: /above|over/i.test(match[2]) ? 'gt' : 'lt', threshold: Number(match[3]) };
  }

  match = /^show (?:all )?members (?:with|where) (.+?) (?:in )?(.+?)\??$/i.exec(normalized);
  if (match) {
    const value = match[1].trim();
    let categoryColumn = dataset.columns.find((column) => normalizeColumnName(column) === normalizeColumnName(match[2]));
    if (categoryColumn) return { operation: 'filterCategory', categoryColumn, value };
  }

  match = /^how many (?:records|rows|members) (?:have|contain) missing (.+?)\??$/i.exec(normalized);
  if (match) {
    let column = dataset.columns.find((item) => normalizeColumnName(item) === normalizeColumnName(match[1]));
    if (!column && /date/i.test(match[1])) {
      column = dataset.columnMetadata?.find((item) => item.type === 'date')?.name;
    }
    if (!column) throw requestError(`Column "${match[1]}" was not found in this dataset.`);
    return { operation: 'missingCount', column };
  }

  if (/^(summarize|summar(y|ise)).*(dataset|data)\??$/i.test(normalized)
    || /^summarize the complete dataset\??$/i.test(normalized)) {
    return { operation: 'datasetSummary' };
  }

  for (const pattern of QUESTION_PATTERNS) {
    const match = pattern.expression.exec(normalized);
    if (!match) continue;

    if (pattern.operation === 'total' || pattern.operation === 'average') {
      return {
        operation: pattern.operation,
        metricColumn: resolveColumn(match[1], dataset, ['number'], 'metric'),
      };
    }

    if (pattern.operation === 'lowestPeriod') {
      const dateColumns = dataset.columnMetadata
        .filter((column) => column.type === 'date' && dataset.columns.includes(column.name))
        .map((column) => column.name);
      if (dateColumns.length === 0) {
        throw requestError('This question needs a profiled date column, but none is available in this dataset.');
      }
      if (dateColumns.length > 1) {
        throw requestError('This question is ambiguous because the dataset has multiple date columns; the supported question format cannot select one.');
      }
      return {
        operation: pattern.operation,
        period: match[1].toLowerCase(),
        metricColumn: resolveColumn(match[2], dataset, ['number'], 'metric'),
        dateColumn: dateColumns[0],
      };
    }

    return {
      operation: pattern.operation,
      categoryColumn: resolveColumn(match[1], dataset, ['string', 'boolean'], 'category'),
      metricColumn: resolveColumn(match[2], dataset, ['number'], 'metric'),
    };
  }

  throw requestError(
    'I could not match that question to a supported pattern. Use one of the listed formats with exact dataset column names.',
    { supportedPatterns: SUPPORTED_QUESTION_PATTERNS },
  );
}

const IDENTIFIER_NAME_PATTERN = /(?:^id$|(?:^|[ _-])(?:id|uuid|guid|sku|code|key)$)/i;

function isIdentifierColumn(column) {
  return Boolean(column?.isIdentifier) || IDENTIFIER_NAME_PATTERN.test(String(column?.name || '').trim());
}

export function buildQuestionSuggestions(columnMetadata, maximum = 12) {
  const numericColumns = columnMetadata.filter(
    (column) => column.type === 'number' && !isIdentifierColumn(column),
  );
  const categoryColumns = columnMetadata.filter(
    (column) => ['string', 'boolean'].includes(column.type)
      && column.semanticType !== 'text'
      && column.uniqueCount > 0
      && !isIdentifierColumn(column),
  );
  const dateColumns = columnMetadata.filter((column) => column.type === 'date');
  const suggestions = [];

  const firstMetric = numericColumns[0];
  if (firstMetric) {
    suggestions.push(`What is the total ${firstMetric.name}?`);
    suggestions.push(`What is the average ${firstMetric.name}?`);
    const firstCategory = categoryColumns[0];
    if (firstCategory) {
      suggestions.push(
        `Which ${firstCategory.name} has the highest ${firstMetric.name}?`,
        `Which ${firstCategory.name} has the lowest ${firstMetric.name}?`,
        `What are the top 5 ${firstCategory.name} by ${firstMetric.name}?`,
      );
    }
    if (dateColumns.length === 1) {
      suggestions.push(`Which month had the lowest ${firstMetric.name}?`);
    }
  }

  for (const metric of numericColumns.slice(1)) {
    suggestions.push(`What is the total ${metric.name}?`, `What is the average ${metric.name}?`);
  }
  for (const category of categoryColumns.slice(1).concat(categoryColumns.slice(0, 1))) {
    for (const metric of numericColumns) {
      suggestions.push(`Which ${category.name} has the highest ${metric.name}?`);
      suggestions.push(`Which ${category.name} has the lowest ${metric.name}?`);
      suggestions.push(`What are the top 5 ${category.name} by ${metric.name}?`);
    }
  }
  return [...new Set(suggestions)].slice(0, maximum);
}
