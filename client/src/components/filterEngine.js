/**
 * Client-side mirror of the backend filter contract. It never filters rows
 * itself — it only builds, validates, and describes the shared filter spec that
 * the backend applies to stored data.
 */

export const OPERATORS_BY_TYPE = {
  string: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'contains', label: 'Contains', arity: 'one' },
    { value: 'notContains', label: 'Does not contain', arity: 'one' },
    { value: 'startsWith', label: 'Starts with', arity: 'one' },
    { value: 'endsWith', label: 'Ends with', arity: 'one' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  number: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'greaterThan', label: 'Greater than', arity: 'one' },
    { value: 'greaterThanOrEqual', label: 'Greater than or equal', arity: 'one' },
    { value: 'lessThan', label: 'Less than', arity: 'one' },
    { value: 'lessThanOrEqual', label: 'Less than or equal', arity: 'one' },
    { value: 'between', label: 'Between', arity: 'two' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  date: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'before', label: 'Before', arity: 'one' },
    { value: 'after', label: 'After', arity: 'one' },
    { value: 'between', label: 'Between dates', arity: 'two' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  boolean: [
    { value: 'isTrue', label: 'True', arity: 'none' },
    { value: 'isFalse', label: 'False', arity: 'none' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  mixed: [
    { value: 'equals', label: 'Equals', arity: 'one' },
    { value: 'notEquals', label: 'Does not equal', arity: 'one' },
    { value: 'contains', label: 'Contains', arity: 'one' },
    { value: 'notContains', label: 'Does not contain', arity: 'one' },
    { value: 'startsWith', label: 'Starts with', arity: 'one' },
    { value: 'endsWith', label: 'Ends with', arity: 'one' },
    { value: 'in', label: 'Is any of', arity: 'list' },
    { value: 'notIn', label: 'Is none of', arity: 'list' },
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
  empty: [
    { value: 'isBlank', label: 'Is blank', arity: 'none' },
    { value: 'isNotBlank', label: 'Is not blank', arity: 'none' },
  ],
};

export function normalizeType(type) {
  return OPERATORS_BY_TYPE[type] ? type : 'string';
}

export function getOperators(type) {
  return OPERATORS_BY_TYPE[normalizeType(type)];
}

export function getOperator(type, operator) {
  return getOperators(type).find((entry) => entry.value === operator) || null;
}

export function defaultOperator(type) {
  const normalized = normalizeType(type);
  if (normalized === 'boolean') return 'isTrue';
  if (normalized === 'empty') return 'isBlank';
  return 'equals';
}

export function createEmptyFilterSpec() {
  return { logic: 'and', conditions: [] };
}

export function createCondition(column, type) {
  return {
    column,
    operator: defaultOperator(type),
    value: '',
    value2: '',
    values: [],
  };
}

export function isFilterSpecActive(spec) {
  return Boolean(spec && Array.isArray(spec.conditions) && spec.conditions.length > 0);
}

export function conditionIsComplete(condition, type) {
  const definition = getOperator(type, condition.operator);
  if (!definition) return false;
  if (definition.arity === 'none') return true;
  if (definition.arity === 'list') return Array.isArray(condition.values) && condition.values.length > 0;
  if (definition.arity === 'two') return String(condition.value || '').trim() !== '' && String(condition.value2 || '').trim() !== '';
  return String(condition.value || '').trim() !== '';
}

export function validateSpec(spec, columnsByName) {
  const errors = [];
  for (const [index, condition] of (spec?.conditions || []).entries()) {
    const metadata = columnsByName[condition.column];
    if (!metadata) {
      errors.push(`Condition ${index + 1}: choose a column.`);
      continue;
    }
    if (!conditionIsComplete(condition, metadata.type)) {
      errors.push(`Condition ${index + 1}: complete the ${metadata.name} filter.`);
      continue;
    }
    if (metadata.type === 'number' || metadata.type === 'date') {
      const definition = getOperator(metadata.type, condition.operator);
      if (definition?.arity === 'two') {
        const lower = condition.value;
        const upper = condition.value2;
        if (metadata.type === 'number' && Number(lower) > Number(upper)) {
          errors.push(`Condition ${index + 1}: the start must be on or before the end.`);
        }
        if (metadata.type === 'date' && lower > upper) {
          errors.push(`Condition ${index + 1}: the start date must be on or before the end date.`);
        }
      }
    }
  }
  return errors;
}

export function describeCondition(condition, type) {
  const definition = getOperator(type, condition.operator);
  if (!definition) return condition.column;
  if (definition.arity === 'none') return `${condition.column} ${definition.label.toLocaleLowerCase('en-US')}`;
  if (definition.arity === 'list') {
    const values = condition.values || [];
    const preview = values.length > 4 ? `${values.slice(0, 4).join(', ')} +${values.length - 4} more` : values.join(', ');
    return `${condition.column} ${definition.label.toLocaleLowerCase('en-US')} ${preview}`;
  }
  if (definition.arity === 'two') return `${condition.column} ${definition.label.toLocaleLowerCase('en-US')} ${condition.value} and ${condition.value2}`;
  return `${condition.column} ${definition.label.toLocaleLowerCase('en-US')} ${condition.value}`;
}

export function describeSpec(spec, columnsByName) {
  return (spec?.conditions || []).map((condition) => describeCondition(
    condition,
    columnsByName[condition.column]?.type || 'string',
  ));
}

export function filtersForColumn(spec, column) {
  if (!isFilterSpecActive(spec)) return [];
  return spec.conditions.filter((condition) => condition.column === column);
}

export function specWithoutColumn(spec, column) {
  if (!isFilterSpecActive(spec)) return createEmptyFilterSpec();
  return {
    logic: spec.logic,
    conditions: spec.conditions.filter((condition) => condition.column !== column),
  };
}

export function addCondition(spec, condition) {
  const current = spec || createEmptyFilterSpec();
  return { logic: current.logic, conditions: [...current.conditions, condition] };
}

export function removeCondition(spec, index) {
  const current = spec || createEmptyFilterSpec();
  return {
    logic: current.logic,
    conditions: current.conditions.filter((_condition, conditionIndex) => conditionIndex !== index),
  };
}

export function updateCondition(spec, index, patch) {
  const current = spec || createEmptyFilterSpec();
  return {
    logic: current.logic,
    conditions: current.conditions.map((condition, conditionIndex) => (
      conditionIndex === index ? { ...condition, ...patch } : condition
    )),
  };
}

export function clearColumn(spec, column) {
  return specWithoutColumn(spec, column);
}

export function filtersToQuery(spec) {
  return isFilterSpecActive(spec) ? JSON.stringify(spec) : undefined;
}

export function sortToQuery(sort) {
  return sort && sort.length > 0 ? JSON.stringify(sort) : undefined;
}

export function nextSortState(sort, column) {
  const current = (sort || []).find((entry) => entry.column === column);
  const withoutColumn = (sort || []).filter((entry) => entry.column !== column);
  if (!current) return [{ column, direction: 'asc' }, ...withoutColumn].slice(0, 5);
  if (current.direction === 'asc') return [{ column, direction: 'desc' }, ...withoutColumn].slice(0, 5);
  return withoutColumn;
}

export function sortDirection(sort, column) {
  return (sort || []).find((entry) => entry.column === column)?.direction || null;
}

export function columnTypeBadge(type) {
  return normalizeType(type);
}

export function valueListEnabled(metadata) {
  if (!metadata) return false;
  if (metadata.type === 'empty') return false;
  return Number(metadata.uniqueCount || 0) > 0;
}
