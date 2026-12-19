export const SUPPORTED_QUESTION_PATTERNS = [
  'Which {category} has the highest {metric}?',
  'Which {category} has the lowest {metric}?',
  'What is the total {metric}?',
  'What is the average {metric}?',
  'What are the top 5 {category} by {metric}?',
  'Which {day|month|year} had the lowest {metric}?',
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

function metadataFor(dataset, columnName) {
  return dataset.columnMetadata?.find((column) => column.name === columnName) || null;
}

function findColumnInText(text, dataset, typeFilter) {
  const normalizedText = normalizeColumnName(text);
  const candidates = dataset.columns.filter((column) => {
    if (!typeFilter) return true;
    const metadata = metadataFor(dataset, column);
    return typeFilter.includes(metadata?.type);
  });
  const matches = candidates
    .map((column) => ({
      column,
      normalized: normalizeColumnName(column),
      index: normalizedText.indexOf(normalizeColumnName(column)),
    }))
    .filter((item) => item.normalized && item.index >= 0)
    .sort((left, right) => right.normalized.length - left.normalized.length || left.index - right.index);
  return matches[0]?.column || null;
}

function findRecentRecord(context) {
  for (const item of [...(context || [])].reverse()) {
    if (item?.selectedRecord && typeof item.selectedRecord === 'object') return item.selectedRecord;
    if (Array.isArray(item?.result) && item.result.length === 1 && typeof item.result[0] === 'object') return item.result[0];
  }
  return null;
}

export function matchQuestion(question, dataset, context = []) {
  const normalized = normalizeQuestion(question);
  const lower = normalized.toLocaleLowerCase('en-US');
  let match;

  for (const pattern of QUESTION_PATTERNS) {
    match = pattern.expression.exec(normalized);
    if (!match) continue;
    if (pattern.operation === 'total' || pattern.operation === 'average') {
      return { operation: pattern.operation, metricColumn: resolveColumn(match[1], dataset, ['number'], 'metric') };
    }
    if (pattern.operation === 'lowestPeriod') {
      const dateColumns = dataset.columnMetadata
        ?.filter((column) => column.type === 'date' && dataset.columns.includes(column.name))
        .map((column) => column.name) || [];
      if (dateColumns.length === 0) throw requestError('This question needs a profiled date column, but none is available in this dataset.');
      if (dateColumns.length > 1) throw requestError('This question is ambiguous because the dataset has multiple date columns; include the date column you mean.');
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

  if (/^(how many|what is (the )?(number|count) of|count)\b/i.test(normalized)
    && /\b(records?|rows?|members?|entries|items?|people)\b/i.test(normalized)) {
    return { operation: 'countRecords' };
  }

  match = /\b(?:missing|blank|empty|not available)\b/i.exec(normalized);
  if (match) {
    const column = findColumnInText(normalized, dataset)
      || (/date|dob|birth/i.test(normalized)
        ? dataset.columnMetadata?.find((item) => item.type === 'date')?.name
        : null);
    if (column) return { operation: 'missingCount', column };
  }

  match = /\b(?:sum|total)\b(?:\s+(?:of|for))?\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(match[1], dataset, ['number']);
    if (metricColumn) return { operation: 'total', metricColumn };
  }
  match = /(?:average|mean)\b(?:\s+(?:of|for))?\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(match[1], dataset, ['number']);
    if (metricColumn) return { operation: 'average', metricColumn };
  }
  match = /\b(?:maximum|max|highest)\b(?:\s+(?:of|for))?\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(match[1], dataset, ['number']);
    if (metricColumn) return { operation: 'maximum', metricColumn };
  }
  match = /\b(?:minimum|min|lowest)\b(?:\s+(?:of|for))?\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(match[1], dataset, ['number']);
    if (metricColumn) return { operation: 'minimum', metricColumn };
  }

  match = /\b(top\s+(\d+)|highest|lowest|maximum|minimum)\b.*?\b(?:by|of|for)\s+(.+?)\s+(?:by|in)\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const limit = match[2] ? Number(match[2]) : 5;
    const categoryColumn = findColumnInText(match[4] || match[3], dataset, ['string', 'boolean']);
    const metricColumn = findColumnInText(match[3] || match[4], dataset, ['number']);
    if (categoryColumn && metricColumn) {
      return { operation: /lowest|minimum/.test(lower) ? 'lowestCategory' : 'highestCategory', categoryColumn, metricColumn, limit: Math.min(limit || 5, 100) };
    }
  }

  match = /^(?:which|what)\s+(.+?)\s+(?:has|had)\s+(?:the\s+)?(highest|lowest|maximum|minimum)\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const categoryColumn = findColumnInText(match[1], dataset, ['string', 'boolean']);
    const metricColumn = findColumnInText(match[3], dataset, ['number']);
    if (categoryColumn && metricColumn) {
      return { operation: /highest|max/.test(match[2]) ? 'highestCategory' : 'lowestCategory', categoryColumn, metricColumn };
    }
  }

  match = /^(?:compare|comparison).+?\b(?:of|for)?\s*(.+?)\s+(?:by|across|between)\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(match[1], dataset, ['number']);
    const categoryColumn = findColumnInText(match[2], dataset, ['string', 'boolean']);
    if (metricColumn && categoryColumn) return { operation: 'compareCategories', categoryColumn, metricColumn };
  }

  match = /(?:which|what)\s+(day|month|year)\s+(?:has|had|shows)\s+(?:the\s+)?(highest|lowest)\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const dateColumns = dataset.columnMetadata?.filter((item) => item.type === 'date') || [];
    if (dateColumns.length === 0) throw requestError('This question needs a profiled date column, but none is available in this dataset.');
    if (dateColumns.length > 1) throw requestError('This question is ambiguous because the dataset has multiple date columns; include the date column you mean.');
    const dateColumn = dateColumns[0].name;
    const metricColumn = findColumnInText(match[3], dataset, ['number']);
    if (dateColumn && metricColumn) {
      return { operation: /highest/.test(match[2]) ? 'highestPeriod' : 'lowestPeriod', period: match[1].toLowerCase(), dateColumn, metricColumn };
    }
  }

  match = /\b(above|over|greater than|below|under|less than|at least|at most|equals?|equal to)\b\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))?/i.exec(normalized);
  if (match) {
    const metricColumn = findColumnInText(normalized, dataset, ['number']);
    if (metricColumn) {
      const threshold = Number(match[2]);
      if (Number.isFinite(threshold)) {
        const operator = /above|over|greater/.test(match[1]) ? 'gt'
          : /below|under|less/.test(match[1]) ? 'lt'
            : /at least/.test(match[1]) ? 'gte'
              : /at most/.test(match[1]) ? 'lte' : 'eq';
        return { operation: 'filterNumeric', metricColumn, operator, threshold };
      }

      match = /^(?:show|list|find|display|get)\b.+?\b(?:with|in|from)\s+(.+?)\??$/i.exec(normalized);
      if (match) {
        const categoryColumn = findColumnInText(match[1], dataset, ['string', 'boolean']);
        if (categoryColumn) {
          const before = normalized.slice(0, normalized.toLocaleLowerCase('en-US').lastIndexOf(normalizeColumnName(categoryColumn).toLocaleLowerCase('en-US'))).trim();
          const value = before.replace(/^(?:show|list|find|display|get)\b/i, '').replace(/^(?:all\s+)?(?:records?|rows?|members?|people|items?|entries)\b/i, '').replace(/\b(?:with|in|from)\b$/i, '').trim();
          if (value) return { operation: 'filterCategory', categoryColumn, value };
        }
      }
    }
  }

  const valueDateMatch = /(?:after|before|from|since|between)\s+([0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}[/-][0-9]{1,2}[/-][0-9]{4})/i.exec(normalized);
  if (valueDateMatch) {
    const dateColumn = findColumnInText(normalized, dataset, ['date'])
      || dataset.columnMetadata?.find((item) => item.type === 'date')?.name;
    if (dateColumn) return { operation: 'filterDate', dateColumn, operator: /before|from|since|after/i.test(normalized) ? (/before/.test(normalized) ? 'before' : 'after') : 'after', value: valueDateMatch[1] };
  }

  match = /^what is(?: the)?\s+(.+?)\s+(?:of|for)\s+(.+?)\??$/i.exec(normalized);
  if (match) {
    const requestedColumn = findColumnInText(match[1], dataset);
    if (!requestedColumn) throw requestError(`Column "${match[1].trim()}" was not found in this dataset.`);
    if (/^(his|her|their|it|this person|that person)$/.test(match[2].trim().toLocaleLowerCase('en-US'))) {
      const record = findRecentRecord(context);
      if (!record) throw requestError('Please identify a person or matching record first, then ask a follow-up question.');
      return { operation: 'recordField', record, fieldColumn: requestedColumn };
    }
    return { operation: 'findValue', identifierColumn: requestedColumn, searchTerm: match[2].trim() };
  }

  if (/^(summarize|summary|describe|overview)\b/i.test(normalized)
    || /\bcomplete dataset\b/i.test(normalized)) {
    return { operation: 'datasetSummary' };
  }

  match = /^(?:find|show|list|search|display|get)\b(?:\s+(?:all\s+)?(?:records?|rows?|members?|people|items?|entries)?\s*(?:for|of|matching|belonging to|named)?\s*)?(.*?)\??$/i.exec(normalized);
  if (match) {
    const searchTerm = match[1].replace(/^(for|of|matching|belonging to|named)\s+/i, '').trim();
    if (/\bby\b|\bacross\b|\bbetween\b/i.test(searchTerm)) {
      throw requestError(
        'Please ask for a comparison using the actual category and numeric column names.',
        { supportedPatterns: SUPPORTED_QUESTION_PATTERNS, availableColumns: dataset.columns },
      );
    }
    if (searchTerm) return { operation: 'findRecords', searchTerm };
  }

  throw requestError(
    'Please include the dataset column or condition you want to analyze, or rephrase the question. For example, ask for a total, average, filter, count, ranking, search, or summary.',
    { supportedPatterns: SUPPORTED_QUESTION_PATTERNS, availableColumns: dataset.columns },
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
