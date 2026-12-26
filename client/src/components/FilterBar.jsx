import { useEffect, useMemo, useState } from 'react';
import { Funnel, Plus, X } from 'lucide-react';
import {
  addCondition,
  clearColumn,
  conditionIsComplete,
  createCondition,
  createEmptyFilterSpec,
  describeCondition,
  getOperators,
  isFilterSpecActive,
  normalizeType,
  removeCondition,
  updateCondition,
  validateSpec,
} from './filterEngine.js';

function ValueInput({ condition, type, onChange }) {
  const definition = getOperators(type).find((entry) => entry.value === condition.operator);
  if (!definition || definition.arity === 'none') return null;
  if (definition.arity === 'list') {
    return (
      <input
        className="filter-value-input"
        aria-label={`Values for ${condition.column}`}
        placeholder="Comma-separated values"
        value={(condition.values || []).join(', ')}
        onChange={(event) => onChange({
          values: event.target.value.split(',').map((value) => value.trim()).filter(Boolean),
        })}
      />
    );
  }
  const inputType = type === 'number' ? 'number' : type === 'date' ? 'date' : 'text';
  return (
    <div className="filter-value-pair">
      <input
        className="filter-value-input"
        aria-label={`${condition.column} value`}
        type={inputType}
        value={condition.value || ''}
        placeholder={definition.arity === 'two' ? 'From' : 'Value'}
        onChange={(event) => onChange({ value: event.target.value })}
      />
      {definition.arity === 'two' && (
        <input
          className="filter-value-input"
          aria-label={`${condition.column} second value`}
          type={inputType}
          value={condition.value2 || ''}
          placeholder="To"
          onChange={(event) => onChange({ value2: event.target.value })}
        />
      )}
    </div>
  );
}

export default function FilterBar({
  columns = [],
  filters,
  onChange,
  onClear,
  disabled = false,
  compact = false,
}) {
  const [draft, setDraft] = useState(filters || createEmptyFilterSpec());
  const [showBuilder, setShowBuilder] = useState(false);

  useEffect(() => {
    setDraft(filters || createEmptyFilterSpec());
  }, [filters]);

  const columnsByName = useMemo(
    () => Object.fromEntries(columns.map((column) => [column.name, column])),
    [columns],
  );
  const activeConditions = filters?.conditions || [];
  const errors = useMemo(() => validateSpec(draft, columnsByName), [draft, columnsByName]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(filters || createEmptyFilterSpec());

  function updateDraft(next) {
    setDraft(next);
  }

  function handleColumnChange(index, columnName) {
    const metadata = columnsByName[columnName];
    const next = updateCondition(draft, index, {
      column: columnName,
      operator: getOperators(metadata?.type || 'string')[0].value,
      value: '',
      value2: '',
      values: [],
    });
    updateDraft(next);
  }

  function handleOperatorChange(index, operator) {
    const current = draft.conditions[index];
    const type = columnsByName[current.column]?.type || 'string';
    const definition = getOperators(type).find((entry) => entry.value === operator);
    updateDraft(updateCondition(draft, index, {
      operator,
      value: definition?.arity === 'none' ? '' : current.value,
      value2: definition?.arity === 'two' ? current.value2 : '',
      values: definition?.arity === 'list' ? current.values : [],
    }));
  }

  function apply() {
    if (errors.length > 0) return;
    onChange(draft.conditions.length > 0 ? draft : createEmptyFilterSpec());
    setShowBuilder(false);
  }

  return (
    <section className={`filter-bar${compact ? ' filter-bar-compact' : ''}`} aria-label="Advanced filters">
      <div className="filter-bar-header">
        <button
          type="button"
          className="filter-bar-toggle"
          aria-expanded={showBuilder}
          onClick={() => setShowBuilder((current) => !current)}
          disabled={disabled}
        >
          <Funnel size={15} aria-hidden="true" />
          <span>Filters</span>
          {activeConditions.length > 0 && <strong className="filter-count">{activeConditions.length}</strong>}
        </button>
        <div className="filter-bar-logic" role="group" aria-label="Combine filters">
          <button
            type="button"
            className={draft.logic === 'and' ? 'active' : ''}
            aria-pressed={draft.logic === 'and'}
            onClick={() => updateDraft({ ...draft, logic: 'and' })}
            disabled={disabled}
          >
            Match all
          </button>
          <button
            type="button"
            className={draft.logic === 'or' ? 'active' : ''}
            aria-pressed={draft.logic === 'or'}
            onClick={() => updateDraft({ ...draft, logic: 'or' })}
            disabled={disabled}
          >
            Match any
          </button>
        </div>
        <button
          type="button"
          className="filter-bar-clear"
          onClick={() => {
            updateDraft(createEmptyFilterSpec());
            onClear();
          }}
          disabled={disabled || activeConditions.length === 0}
        >
          Clear all
        </button>
      </div>

      {activeConditions.length > 0 && (
        <div className="filter-chips" aria-label="Active filters">
          {activeConditions.map((condition, index) => (
            <span className="filter-chip" key={`${condition.column}-${index}`}>
              {describeCondition(condition, columnsByName[condition.column]?.type || 'string')}
              <button
                type="button"
                aria-label={`Remove filter ${describeCondition(condition, columnsByName[condition.column]?.type || 'string')}`}
                onClick={() => onChange(removeCondition(filters, index))}
                disabled={disabled}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {showBuilder && (
        <div className="filter-builder">
          {draft.conditions.length === 0 && (
            <p className="filter-builder-empty">Add a condition to narrow the dataset. Filters are applied on the backend before sorting and pagination.</p>
          )}
          {draft.conditions.map((condition, index) => {
            const type = normalizeType(columnsByName[condition.column]?.type || 'string');
            const definition = getOperators(type).find((entry) => entry.value === condition.operator);
            return (
              <div className="filter-condition" key={`${condition.column}-${index}`}>
                <span className="filter-condition-logic">{index === 0 ? 'Where' : draft.logic === 'or' ? 'Or' : 'And'}</span>
                <select
                  aria-label={`Condition ${index + 1} column`}
                  value={condition.column}
                  onChange={(event) => handleColumnChange(index, event.target.value)}
                  disabled={disabled}
                >
                  <option value="">Choose column</option>
                  {columns.map((column) => <option value={column.name} key={column.name}>{column.name}</option>)}
                </select>
                <select
                  aria-label={`Condition ${index + 1} operator`}
                  value={condition.operator}
                  onChange={(event) => handleOperatorChange(index, event.target.value)}
                  disabled={disabled || !columnsByName[condition.column]}
                >
                  {getOperators(type).map((operator) => (
                    <option value={operator.value} key={operator.value}>{operator.label}</option>
                  ))}
                </select>
                <ValueInput
                  condition={condition}
                  type={type}
                  onChange={(patch) => updateDraft(updateCondition(draft, index, patch))}
                />
                {definition?.arity === 'none' && <span className="filter-condition-note">{definition.label}</span>}
                <button
                  type="button"
                  className="filter-condition-remove"
                  aria-label={`Remove condition ${index + 1}`}
                  onClick={() => updateDraft(removeCondition(draft, index))}
                  disabled={disabled}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            );
          })}
          {errors.length > 0 && (
            <ul className="filter-builder-errors" role="alert">
              {errors.map((error) => <li key={error}>{error}</li>)}
            </ul>
          )}
          <div className="filter-builder-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                const first = columns[0];
                if (!first) return;
                updateDraft(addCondition(draft, createCondition(first.name, first.type)));
              }}
              disabled={disabled || columns.length === 0}
            >
              <Plus size={14} aria-hidden="true" /> Add condition
            </button>
            <div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  updateDraft(filters || createEmptyFilterSpec());
                  setShowBuilder(false);
                }}
                disabled={disabled}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button filter-apply"
                onClick={apply}
                disabled={disabled || errors.length > 0 || !dirty}
              >
                Apply filters
              </button>
            </div>
          </div>
        </div>
      )}

      {activeConditions.length > 0 && (
        <div className="filter-bar-footer">
          <span>{activeConditions.length} active condition{activeConditions.length === 1 ? '' : 's'} · {filters?.logic === 'or' ? 'match any' : 'match all'}</span>
          <button type="button" className="text-button" onClick={() => setShowBuilder(true)} disabled={disabled}>Edit filters</button>
        </div>
      )}
    </section>
  );
}

export { conditionIsComplete, clearColumn };
