import { describe, expect, it } from 'vitest';
import { buildRowsParams } from '../services/filterApi.js';
import {
  createCondition,
  createEmptyFilterSpec,
  describeCondition,
  filtersForColumn,
  getOperators,
  isFilterSpecActive,
  nextSortState,
  sortDirection,
  specWithoutColumn,
  updateCondition,
  validateSpec,
} from './filterEngine.js';

describe('client filter engine contract', () => {
  it('serializes filters, sorting, and search for the rows endpoint', () => {
    const params = buildRowsParams({
      page: 2,
      limit: 50,
      search: 'north',
      filters: { logic: 'or', conditions: [{ column: 'amount', operator: 'greaterThan', value: '100' }] },
      sort: [{ column: 'name', direction: 'desc' }],
    });

    expect(params.page).toBe(2);
    expect(params.limit).toBe(50);
    expect(params.search).toBe('north');
    expect(JSON.parse(params.filters).logic).toBe('or');
    expect(JSON.parse(params.sort)[0]).toEqual({ column: 'name', direction: 'desc' });
  });

  it('omits empty filter, sort, and search parameters', () => {
    const params = buildRowsParams({ page: 1, limit: 20, filters: createEmptyFilterSpec(), sort: [] });
    expect(params.filters).toBeUndefined();
    expect(params.sort).toBeUndefined();
    expect(params.search).toBeUndefined();
  });

  it('filters conditions by column and detects active specs', () => {
    const spec = {
      logic: 'and',
      conditions: [
        { column: 'name', operator: 'contains', value: 'a' },
        { column: 'amount', operator: 'greaterThan', value: '10' },
      ],
    };
    expect(filtersForColumn(spec, 'name')).toHaveLength(1);
    expect(filtersForColumn(spec, 'missing')).toHaveLength(0);
    expect(isFilterSpecActive(spec)).toBe(true);
    expect(isFilterSpecActive(createEmptyFilterSpec())).toBe(false);
    expect(specWithoutColumn(spec, 'name').conditions).toHaveLength(1);
    expect(updateCondition(spec, 0, { value: 'b' }).conditions[0].value).toBe('b');
  });

  it('creates conditions with the default operator for each type', () => {
    expect(createCondition('amount', 'number')).toMatchObject({ column: 'amount', operator: 'equals' });
    expect(createCondition('recorded', 'date').operator).toBe('equals');
    expect(createCondition('active', 'boolean').operator).toBe('isTrue');
    expect(createCondition('name', 'string').operator).toBe('equals');
  });

  it('exposes the required operators per type', () => {
    expect(getOperators('string').map((entry) => entry.value)).toContain('startsWith');
    expect(getOperators('number').map((entry) => entry.value)).toContain('between');
    expect(getOperators('date').map((entry) => entry.value)).toContain('between');
    expect(getOperators('boolean').map((entry) => entry.value)).toEqual(['isTrue', 'isFalse', 'isBlank', 'isNotBlank']);
  });

  it('describes conditions using the detected column type', () => {
    expect(describeCondition({ column: 'amount', operator: 'greaterThanOrEqual', value: '10' }, 'number')).toBe('amount greater than or equal 10');
    expect(describeCondition({ column: 'recorded', operator: 'before', value: '2024-02-01' }, 'date')).toBe('recorded before 2024-02-01');
    expect(describeCondition({ column: 'active', operator: 'isFalse' }, 'boolean')).toBe('active false');
  });

  it('cycles sort state and resolves the active direction', () => {
    expect(nextSortState([], 'amount')).toEqual([{ column: 'amount', direction: 'asc' }]);
    expect(nextSortState([{ column: 'amount', direction: 'asc' }], 'amount')).toEqual([{ column: 'amount', direction: 'desc' }]);
    expect(nextSortState([{ column: 'amount', direction: 'desc' }], 'amount')).toEqual([]);
    expect(sortDirection([{ column: 'amount', direction: 'asc' }], 'amount')).toBe('asc');
    expect(sortDirection([{ column: 'amount', direction: 'asc' }], 'other')).toBeNull();
  });

  it('validates specs against the known columns and operators', () => {
    const columns = {
      name: { name: 'name', type: 'string' },
      amount: { name: 'amount', type: 'number' },
    };
    expect(validateSpec({ logic: 'and', conditions: [{ column: 'missing', operator: 'equals', value: 'x' }] }, columns)).toHaveLength(1);
    expect(validateSpec({ logic: 'and', conditions: [{ column: 'amount', operator: 'contains', value: 'x' }] }, columns)).toHaveLength(1);
    expect(validateSpec({ logic: 'and', conditions: [{ column: 'amount', operator: 'between', value: '10', value2: '5' }] }, columns)).toHaveLength(1);
    expect(validateSpec({ logic: 'and', conditions: [{ column: 'amount', operator: 'greaterThan', value: '10' }] }, columns)).toHaveLength(0);
  });
});
