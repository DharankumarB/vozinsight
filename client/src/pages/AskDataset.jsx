import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../services/api.js';
import { fetchDatasetColumns } from '../services/filterApi.js';
import { createEmptyFilterSpec, isFilterSpecActive } from '../components/filterEngine.js';
import FilterBar from '../components/FilterBar.jsx';

function ResultView({ result }) {
  if (result === null || result === undefined) {
    return <p className="ask-no-result">No values were available for this calculation.</p>;
  }
  if (!Array.isArray(result)) return <strong className="ask-single-result">{String(result)}</strong>;
  if (result.length === 0) return <p className="ask-no-result">No comparable values were found.</p>;
  if (typeof result[0] === 'object' && result[0] !== null) {
    const columns = [...new Set(result.flatMap((item) => Object.keys(item)))].slice(0, 8);
    return (
      <div className="ask-result-table-scroll">
        <table className="ask-result-table">
          <thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{result.slice(0, 50).map((item, index) => (
            <tr key={index}>{columns.map((column) => <td key={column}>{item[column] === null || item[column] === undefined || item[column] === '' ? 'Unavailable' : String(item[column])}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    );
  }

  return (
    <ol className="ask-result-list">
      {result.map((item, index) => {
        const label = item.category ?? item.period ?? `Result ${index + 1}`;
        const total = item.total;
        return (
          <li key={`${label}-${index}`}>
            <span>{label}</span>
            {total !== undefined && <strong>{Number(total).toLocaleString(undefined, { maximumFractionDigits: 6 })}</strong>}
          </li>
        );
      })}
    </ol>
  );
}

function CalculationDetails({ data }) {
  const { calculation } = data;
  const counts = [
    ['Rows included', calculation.rowsIncluded],
    ['Valid metric values', calculation.validMetricValues],
    ['Missing metric values excluded', calculation.missingMetricValuesExcluded],
    ['Invalid metric values excluded', calculation.invalidMetricValuesExcluded],
    ['Missing category values excluded', calculation.missingCategoryValuesExcluded],
    ['Missing dates excluded', calculation.missingDateValuesExcluded],
    ['Invalid dates excluded', calculation.invalidDateValuesExcluded],
  ];

  return (
    <section className="ask-calculation">
      <div className="ask-section-heading">
        <div><div className="eyebrow">HOW IT WAS CALCULATED</div><h2>{data.operation}</h2></div>
        <span>{data.rowCount.toLocaleString()} rows scanned</span>
      </div>
      <p className="ask-calculation-description">{calculation.description}</p>
      <div className="ask-calculation-meta">
        <span>Grouping <strong>{calculation.groupingColumn || calculation.dateColumn || 'None'}</strong></span>
        <span>Metric <strong>{calculation.metricColumn}</strong></span>
        {calculation.period && <span>Period <strong>{calculation.period}</strong></span>}
        {calculation.filtered && <span>Filters applied <strong>Yes · {calculation.filteredOutCount.toLocaleString()} rows excluded</strong></span>}
      </div>
      <div className="ask-exclusion-grid">
        {counts.map(([label, count]) => (
          <div className="ask-count" key={label}><span>{label}</span><strong>{count.toLocaleString()}</strong></div>
        ))}
      </div>
      <div className="ask-columns-used">
        <span>Columns used</span>
        {data.columnsUsed.map((column) => <code key={column}>{column}</code>)}
      </div>
      <div className="ask-result-block">
        <h3>Result</h3>
        <ResultView result={data.result} />
      </div>
    </section>
  );
}

export default function AskDataset() {
  const { datasetId } = useParams();
  const [searchParams] = useSearchParams();
  const sheetId = searchParams.get('sheetId') || null;
  const [dataset, setDataset] = useState(null);
  const [datasetLoading, setDatasetLoading] = useState(true);
  const [datasetError, setDatasetError] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [history, setHistory] = useState([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [supportedPatterns, setSupportedPatterns] = useState([]);
  const [columns, setColumns] = useState([]);
  const [columnsError, setColumnsError] = useState('');
  const [filters, setFilters] = useState(createEmptyFilterSpec());

  useEffect(() => {
    const controller = new AbortController();
    api.get(`/datasets/${datasetId}`, { signal: controller.signal })
      .then(({ data }) => setDataset(data.dataset))
      .catch((error) => {
        if (error.name !== 'CanceledError' && error.code !== 'ERR_CANCELED') {
          setDatasetError(error.response?.data?.message || 'Could not load this dataset.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDatasetLoading(false);
      });
    return () => controller.abort();
  }, [datasetId]);

  useEffect(() => {
    let cancelled = false;
    setColumnsError('');
    fetchDatasetColumns(datasetId, sheetId)
      .then((nextColumns) => { if (!cancelled) setColumns(nextColumns); })
      .catch((requestError) => {
        if (!cancelled) setColumnsError(requestError.response?.data?.message || 'Could not load column filter options.');
      });
    return () => { cancelled = true; };
  }, [datasetId, sheetId]);

  const suggestions = dataset?.suggestedQuestions || [];

  async function handleAsk(event) {
    event.preventDefault();
    const submittedQuestion = question.trim();
    if (!submittedQuestion || asking) return;

    setAsking(true);
    setAskError('');
    setSupportedPatterns([]);
    setAnswer(null);
    try {
      const context = history.length
        ? history.slice(0, 10).map((item) => ({
            question: item.question,
            result: item.result,
            selectedRecord: item.selectedRecord || null,
          }))
        : undefined;
      const body = {
        question: submittedQuestion,
        ...(context ? { context } : {}),
        ...(isFilterSpecActive(filters) ? { filters } : {}),
        ...(sheetId ? { sheetId } : {}),
      };
      const { data } = await api.post(
        `/datasets/${datasetId}/ask`,
        body,
        { timeout: 60000 },
      );
      setAnswer(data.data);
      setHistory((previous) => [{ ...data.data, historyId: `${Date.now()}-${previous.length}` }, ...previous]);
    } catch (error) {
      const details = error.response?.data?.details;
      const fallbackMessage = error.code === 'ECONNABORTED'
        ? 'The question analysis timed out. Please try again.'
        : !error.response
          ? 'Network error while analyzing your question. Please check your connection and try again.'
          : 'Could not answer this question. Please try again.';
      setAskError(error.response?.data?.message || fallbackMessage);
      setSupportedPatterns(Array.isArray(details?.supportedPatterns) ? details.supportedPatterns : []);
    } finally {
      setAsking(false);
    }
  }

  if (datasetLoading) {
    return <div className="ask-feedback" role="status">Loading dataset details…</div>;
  }
  if (datasetError || !dataset) {
    return (
      <section className="ask-feedback ask-error" role="alert">
        <h1>Ask VOZINSIGHT unavailable</h1>
        <p>{datasetError || 'Dataset not found.'}</p>
        <Link className="back-link" to="/">Back to datasets</Link>
      </section>
    );
  }

  return (
    <div className="ask-page">
      <header className="ask-heading">
        <div>
          <Link className="back-link" to={`/datasets/${datasetId}`}>← Dataset overview</Link>
          <div className="eyebrow ask-eyebrow">INSIGHTAI · DETERMINISTIC ANALYSIS</div>
          <h1>Ask VOZINSIGHT</h1>
          <p>Questions about <strong>{dataset.name}</strong> · {dataset.rowCount.toLocaleString()} rows</p>
        </div>
        <Link className="secondary-button ask-profile-link" to={`/datasets/${datasetId}/dashboard`}>Open VisualIQ</Link>
      </header>

      <FilterBar
        columns={columns}
        filters={filters}
        onChange={(next) => setFilters(next)}
        onClear={() => setFilters(createEmptyFilterSpec())}
      />
      {columnsError && <p className="ask-error-message" role="alert">{columnsError}</p>}
      {isFilterSpecActive(filters) && (
        <p className="ask-filter-note">InsightAI answers are calculated from the rows matching the active filters.</p>
      )}

      <section className="ask-composer">
        <div className="ask-section-heading">
          <div><div className="eyebrow">ASK A QUESTION</div><h2>Explore your dataset</h2></div>
          <span>Answers use stored data only</span>
        </div>
        <form onSubmit={handleAsk}>
          <label className="ask-question-label" htmlFor="insight-question">Your question</label>
          <textarea
            id="insight-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask a question about this dataset..."
            maxLength={300}
            rows={3}
            required
            aria-describedby="ask-character-count"
          />
          <div className="ask-submit-row">
            <span id="ask-character-count">{question.length}/300</span>
            <button className="primary-button upload-button" type="submit" disabled={asking || !question.trim()}>
              {asking ? 'Calculating…' : 'Ask question'}
            </button>
          </div>
        </form>
        {askError && (
          <div className="ask-error-message" role="alert">
            <p>{askError}</p>
            {supportedPatterns.length > 0 && (
              <ul>{supportedPatterns.map((pattern) => <li key={pattern}>{pattern}</li>)}</ul>
            )}
          </div>
        )}
      </section>

      <section className="ask-suggestions">
        <div className="ask-section-heading">
          <div><div className="eyebrow">BASED ON THIS DATASET</div><h2>Suggested questions</h2></div>
        </div>
        {suggestions.length ? (
          <div className="ask-suggestion-list">
            {suggestions.map((suggestion) => (
              <button type="button" key={suggestion} onClick={() => setQuestion(suggestion)}>{suggestion}</button>
            ))}
          </div>
        ) : (
          <p className="ask-no-suggestions">No supported suggestions are available. You can still ask a custom question about this dataset.</p>
        )}
      </section>

      {answer && (
        <section className="ask-answer-card" aria-live="polite">
          <div className="ask-question-echo"><span>QUESTION</span><p>{answer.question}</p></div>
          <div className="ask-answer-copy"><div className="eyebrow">VERIFIED ANSWER</div><p>{answer.answer}</p></div>
          <CalculationDetails data={answer} />
        </section>
      )}

      <section className="ask-history">
        <div className="ask-section-heading">
          <div><div className="eyebrow">THIS PAGE SESSION</div><h2>Question history</h2></div>
          <button type="button" className="secondary-button" onClick={() => setHistory([])} disabled={history.length === 0}>Clear history</button>
        </div>
        {history.length ? (
          <div className="ask-history-list">
            {history.map((item) => (
              <article className="ask-history-item" key={item.historyId}>
                <p>{item.question}</p>
                <span>{item.answer}</span>
              </article>
            ))}
          </div>
        ) : <p className="ask-empty-history">Your questions and verified answers will appear here during this page session.</p>}
      </section>
    </div>
  );
}
