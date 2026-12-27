import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, LoaderCircle, Search, X } from 'lucide-react';
import { fetchColumnValues } from '../services/filterApi.js';
import {
  filtersForColumn,
  getOperators,
  normalizeType,
  specWithoutColumn,
} from './filterEngine.js';

const PAGE_SIZE = 100;
const MAX_LOADED_VALUES = 1000;

function initialCondition(column, conditions) {
  const existing = conditions[0];
  const type = normalizeType(column.type);
  if (existing) return { ...existing };
  return {
    column: column.name,
    operator: getOperators(type)[0].value,
    value: '',
    value2: '',
    values: [],
    caseSensitive: false,
  };
}

export default function ColumnFilterMenu({
  datasetId,
  column,
  filters,
  onApply,
  onClose,
  sheetId = null,
  sort = [],
  onSort = null,
}) {
  const conditions = useMemo(() => filtersForColumn(filters, column.name), [filters, column.name]);
  const type = normalizeType(column.type);
  const [draft, setDraft] = useState(() => initialCondition(column, conditions));
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [values, setValues] = useState([]);
  const [total, setTotal] = useState(0);
  const [blankCount, setBlankCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const containerRef = useRef(null);
  const definition = getOperators(type).find((entry) => entry.value === draft.operator);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!definition || definition.arity !== 'list') return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchColumnValues(datasetId, column.name, {
      q: debouncedSearch,
      offset: 0,
      limit: PAGE_SIZE,
      filters: specWithoutColumn(filters, column.name),
      sheetId,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        setValues(data.values || []);
        setTotal(data.total || 0);
        setBlankCount(Number(data.blankCount) || 0);
        setHasMore(Boolean(data.hasMore));
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return;
        setError(requestError.response?.data?.message || 'Could not load column values.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [datasetId, column.name, debouncedSearch, filters, definition?.arity]);

  useEffect(() => {
    function handlePointer(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) onClose();
    }
    function handleKey(event) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  function toggleValue(value) {
    setDraft((current) => {
      const selected = new Set(current.values || []);
      if (selected.has(value)) selected.delete(value);
      else selected.add(value);
      return { ...current, values: [...selected] };
    });
  }

  async function selectAll() {
    if (total > values.length && total <= MAX_LOADED_VALUES) {
      setLoading(true);
      try {
        const collected = [...values];
        let offset = values.length;
        while (offset < total) {
          const data = await fetchColumnValues(datasetId, column.name, {
            q: debouncedSearch,
            offset,
            limit: PAGE_SIZE,
            filters: specWithoutColumn(filters, column.name),
            sheetId,
          });
          collected.push(...(data.values || []));
          offset += (data.values || []).length;
          if ((data.values || []).length === 0) break;
        }
        setValues(collected);
        setHasMore(false);
        setDraft((current) => ({ ...current, values: collected.map((entry) => entry.value) }));
      } catch (requestError) {
        setError(requestError.response?.data?.message || 'Could not load all values.');
      } finally {
        setLoading(false);
      }
      return;
    }
    if (total > values.length) {
      // More values than can be loaded: clearing the condition includes every value.
      onApply(specWithoutColumn(filters, column.name));
      onClose();
      return;
    }
    setDraft((current) => ({ ...current, values: values.map((entry) => entry.value) }));
  }

  function apply() {
    if (!definition) return;
    if (definition.arity === 'one' && String(draft.value || '').trim() === '') return;
    if (definition.arity === 'two' && (String(draft.value || '').trim() === '' || String(draft.value2 || '').trim() === '')) return;
    if (definition.arity === 'list' && (draft.values || []).length === 0) return;
    const condition = {
      column: column.name,
      operator: draft.operator,
      value: definition.arity === 'one' || definition.arity === 'two' ? draft.value : '',
      value2: definition.arity === 'two' ? draft.value2 : '',
      values: definition.arity === 'list' ? draft.values : [],
      // Carried through explicitly: rebuilding the condition without it made the
      // Match case checkbox a no-op.
      caseSensitive: draft.caseSensitive === true,
    };
    onApply({
      logic: filters?.logic || 'and',
      conditions: [...(filters?.conditions || []).filter((entry) => entry.column !== column.name), condition],
    });
    onClose();
  }

  const canApply = Boolean(definition) && (
    definition.arity === 'none'
    || (definition.arity === 'one' && String(draft.value || '').trim() !== '')
    || (definition.arity === 'two' && String(draft.value || '').trim() !== '' && String(draft.value2 || '').trim() !== '')
    || (definition.arity === 'list' && (draft.values || []).length > 0)
  );

  return (
    <div className="column-filter-menu" ref={containerRef} role="dialog" aria-label={`Filter ${column.name}`}>
      <div className="column-filter-heading">
        <strong>{column.name}</strong>
        <span className={`type-badge type-${type}`}>{type}</span>
        <button type="button" className="column-filter-close" aria-label="Close filter" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {conditions.length > 1 && (
        <p className="column-filter-note">This column has {conditions.length} conditions. Applying here replaces them; use Edit filters to keep multiple conditions.</p>
      )}
      <label className="column-filter-field">
        <span>Operator</span>
        <select
          value={draft.operator}
          onChange={(event) => setDraft((current) => ({
            ...current,
            operator: event.target.value,
            value: '',
            value2: '',
            values: [],
          }))}
        >
          {getOperators(type).map((operator) => (
            <option value={operator.value} key={operator.value}>{operator.label}</option>
          ))}
        </select>
      </label>

      {definition?.arity === 'one' && (
        <label className="column-filter-field">
          <span>Value</span>
          <input
            type={type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}
            value={draft.value || ''}
            placeholder={type === 'date' ? 'YYYY-MM-DD' : 'Enter a value'}
            onChange={(event) => setDraft((current) => ({ ...current, value: event.target.value }))}
          />
        </label>
      )}
      {definition?.arity === 'two' && (
        <div className="column-filter-pair">
          <label className="column-filter-field">
            <span>{type === 'date' ? 'From date' : 'From'}</span>
            <input
              type={type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}
              value={draft.value || ''}
              onChange={(event) => setDraft((current) => ({ ...current, value: event.target.value }))}
            />
          </label>
          <label className="column-filter-field">
            <span>{type === 'date' ? 'To date' : 'To'}</span>
            <input
              type={type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}
              value={draft.value2 || ''}
              onChange={(event) => setDraft((current) => ({ ...current, value2: event.target.value }))}
            />
          </label>
        </div>
      )}

      {definition?.arity === 'list' && (
        <div className="column-filter-values">
          <div className="column-filter-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={search}
              placeholder="Search values"
              aria-label={`Search ${column.name} values`}
              onChange={(event) => setSearch(event.target.value)}
            />
            {loading && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
          </div>
          <div className="column-filter-value-actions">
            <button type="button" onClick={selectAll} disabled={loading || total === 0}>Select all</button>
            <button type="button" onClick={() => setDraft((current) => ({ ...current, values: [] }))} disabled={loading || (draft.values || []).length === 0}>
              Deselect all
            </button>
            <span>
              {(draft.values || []).length} selected · {total.toLocaleString()} unique
              {blankCount > 0 && ` · ${blankCount.toLocaleString()} blank`}
            </span>
          </div>
          <div className="column-filter-value-list">
            {error && <p className="column-filter-error" role="alert">{error}</p>}
            {!error && values.length === 0 && !loading && <p className="column-filter-empty">No values match this search.</p>}
            {values.map((entry) => (
              <label className="column-filter-value" key={entry.value}>
                <input
                  type="checkbox"
                  checked={(draft.values || []).includes(entry.value)}
                  onChange={() => toggleValue(entry.value)}
                />
                <span title={entry.value}>{entry.value}</span>
                <strong>{entry.count.toLocaleString()}</strong>
              </label>
            ))}
            {hasMore && (
              <button
                type="button"
                className="column-filter-more"
                onClick={async () => {
                  setLoading(true);
                  try {
                    const data = await fetchColumnValues(datasetId, column.name, {
                      q: debouncedSearch,
                      offset: values.length,
                      limit: PAGE_SIZE,
                      filters: specWithoutColumn(filters, column.name),
                      sheetId,
                    });
                    setValues((current) => [...current, ...(data.values || [])]);
                    setHasMore(Boolean(data.hasMore));
                  } catch (requestError) {
                    setError(requestError.response?.data?.message || 'Could not load more values.');
                  } finally {
                    setLoading(false);
                  }
                }}
                disabled={loading}
              >
                Load more values
              </button>
            )}
          </div>
        </div>
      )}

      {type === 'string' && (
        <label className="column-filter-case">
          <input
            type="checkbox"
            checked={draft.caseSensitive === true}
            onChange={(event) => setDraft((current) => ({ ...current, caseSensitive: event.target.checked }))}
          />
          Match case (off = ignore capitalisation, Excel's default)
        </label>
      )}

      {onSort && (
        <div className="column-filter-sort">
          <span>Sort this column</span>
          <div>
            <button
              type="button"
              className={`secondary-button${sort[0]?.column === column.name && sort[0]?.direction === 'asc' ? ' active' : ''}`}
              onClick={() => onSort(column.name, 'asc')}
            >A → Z / smallest first</button>
            <button
              type="button"
              className={`secondary-button${sort[0]?.column === column.name && sort[0]?.direction === 'desc' ? ' active' : ''}`}
              onClick={() => onSort(column.name, 'desc')}
            >Z → A / largest first</button>
            {sort.length > 0 && (
              <button type="button" className="text-button" onClick={() => onSort(column.name, null)}>Clear sort</button>
            )}
          </div>
        </div>
      )}

      <div className="column-filter-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            onApply(specWithoutColumn(filters, column.name));
            onClose();
          }}
        >
          Clear column filter
        </button>
        <div>
          <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary-button filter-apply" onClick={apply} disabled={!canApply}>
            <Check size={14} aria-hidden="true" /> Apply
          </button>
        </div>
      </div>
    </div>
  );
}
