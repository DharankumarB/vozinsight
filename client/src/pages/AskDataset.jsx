import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../services/api.js';
import { fetchDatasetColumns } from '../services/filterApi.js';
import { createEmptyFilterSpec, isFilterSpecActive } from '../components/filterEngine.js';
import FilterBar from '../components/FilterBar.jsx';

const RESULT_NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

/**
 * A single analytical result, rendered as the compact card the reader acts on.
 *
 * The engine returns one of a small number of shapes — a scalar, a ranked list of
 * `{ category|period, total }`, an array of row objects, or an array of strings.
 * This renders each shape for what it is rather than forcing everything into a
 * table, so a total reads as a number and a ranking reads as a ranking.
 */
function ResultCard({ result }) {
  if (result === null || result === undefined) {
    return <p className="ask-no-result">No values were available for this calculation.</p>;
  }
  if (!Array.isArray(result)) {
    return (
      <div className="ask-result-card ask-result-card-scalar">
        <span className="ask-result-card-label">Result</span>
        <strong className="ask-result-headline">{String(result)}</strong>
      </div>
    );
  }
  if (result.length === 0) {
    return <p className="ask-no-result">No comparable values were found.</p>;
  }
  if (typeof result[0] === 'object' && result[0] !== null) {
    // A ranking or a period series: label + total. Render the whole set — the
    // engine already caps rankings at five and period ties are the point of the
    // answer, so truncating here would hide the very thing being asked.
    if ('total' in result[0]) {
      return (
        <div className="ask-result-card">
          <ol className="ask-result-list">
            {result.map((item, index) => {
              const label = item.category ?? item.period ?? `Result ${index + 1}`;
              return (
                <li key={`${label}-${index}`}>
                  <span className="ask-result-rank">{index + 1}</span>
                  <span className="ask-result-list-label">{label}</span>
                  <strong>{RESULT_NUMBER.format(Number(item.total))}</strong>
                </li>
              );
            })}
          </ol>
        </div>
      );
    }
    // A set of matching records. The table scrolls inside its own container so a
    // wide row never widens the page.
    const columns = [...new Set(result.flatMap((item) => Object.keys(item)))].slice(0, 8);
    return (
      <div className="ask-result-card">
        <div className="ask-result-table-scroll">
          <table className="ask-result-table">
            <thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
            <tbody>{result.slice(0, 50).map((item, index) => (
              <tr key={index}>{columns.map((column) => <td key={column}>{item[column] === null || item[column] === undefined || item[column] === '' ? 'Unavailable' : String(item[column])}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    );
  }

  // An array of strings — an identifier lookup, for example.
  return (
    <div className="ask-result-card">
      <ul className="ask-result-values">
        {result.map((value, index) => <li key={`${value}-${index}`}>{String(value)}</li>)}
      </ul>
    </div>
  );
}

/**
 * The audit trail behind an answer.
 *
 * Every number here is produced by the engine's own counters — rows scanned,
 * valid values, and each exclusion reason — so a reader can see exactly why a
 * figure is what it is. It is collapsed by default: the answer and its result
 * card are the product, and this is the evidence you open when you want to
 * check the working.
 */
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
        <div><div className="eyebrow">HOW IT WAS CALCULATED</div><h3>{data.operation}</h3></div>
        <span>{data.rowCount.toLocaleString()} rows scanned</span>
      </div>
      <p className="ask-calculation-description">{calculation.description}</p>
      <div className="ask-calculation-meta">
        <span>Grouping <strong>{calculation.groupingColumn || calculation.dateColumn || 'None'}</strong></span>
        <span>Metric <strong>{calculation.metricColumn || 'None'}</strong></span>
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
        {data.columnsUsed.length
          ? data.columnsUsed.map((column) => <code key={column}>{column}</code>)
          : <span className="ask-columns-none">None</span>}
      </div>
    </section>
  );
}

/**
 * Copy the verified answer text.
 *
 * `navigator.clipboard` is unavailable in insecure contexts and in jsdom, so the
 * handler falls back to a hidden textarea and reports failure rather than
 * pretending the copy worked. The status is announced through a polite live
 * region so a screen-reader user knows the result reached the clipboard.
 */
function CopyButton({ text, id, copiedId, onCopied }) {
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'absolute';
        area.style.left = '-9999px';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (!ok) throw new Error('copy command was rejected');
      }
      setFailed(false);
      onCopied(id);
    } catch {
      setFailed(true);
      onCopied(null);
    }
  }

  const copied = copiedId === id;
  return (
    <button
      type="button"
      className="ask-copy-button"
      onClick={copy}
      aria-label={copied ? 'Answer copied to clipboard' : 'Copy answer to clipboard'}
    >
      {copied ? 'Copied' : failed ? 'Copy failed' : 'Copy answer'}
    </button>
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
  const [history, setHistory] = useState([]);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [supportedPatterns, setSupportedPatterns] = useState([]);
  const [expandedEvidence, setExpandedEvidence] = useState(() => new Set());
  const [copiedId, setCopiedId] = useState(null);
  const [columns, setColumns] = useState([]);
  const [columnsError, setColumnsError] = useState('');
  const [filters, setFilters] = useState(createEmptyFilterSpec());

  // The sequence number of the most recent ask. A response is only applied when
  // its number still matches, so a slow earlier question can never overwrite a
  // newer answer — the failure mode when two requests are in flight at once.
  const requestSeq = useRef(0);
  const threadRef = useRef(null);
  // The composer reads the textarea's live value at submit time rather than the
  // `question` state: a programmatic fill and an immediate keypress can race the
  // controlled-input re-render and otherwise submit the previous text.
  const textareaRef = useRef(null);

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

  // Keep the newest message in view. The thread scrolls inside its own region so
  // the composer below it stays reachable on a phone.
  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [history, asking]);

  const suggestions = dataset?.suggestedQuestions || [];

  /**
   * Ask a question. `submitted` lets a suggestion submit its own text without
   * first round-tripping through the composer.
   *
   * A newer ask supersedes an older one rather than being blocked by it: the
   * sequence number is checked before the response is applied, so rapid
   * questions cannot leave a stale answer on screen.
   */
  async function submitQuestion(rawText) {
    const submittedQuestion = (rawText ?? question).trim();
    if (!submittedQuestion) return;

    const seq = (requestSeq.current += 1);
    setAsking(true);
    setAskError('');
    setSupportedPatterns([]);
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
      if (seq !== requestSeq.current) return; // a newer question already won
      setHistory((previous) => [{ ...data.data, historyId: `${Date.now()}-${previous.length}` }, ...previous]);
    } catch (error) {
      if (seq !== requestSeq.current) return; // superseded: keep the newer state
      const details = error.response?.data?.details;
      const fallbackMessage = error.code === 'ECONNABORTED'
        ? 'The question analysis timed out. Please try again.'
        : !error.response
          ? 'Network error while analyzing your question. Please check your connection and try again.'
          : 'Could not answer this question. Please try again.';
      setAskError(error.response?.data?.message || fallbackMessage);
      setSupportedPatterns(Array.isArray(details?.supportedPatterns) ? details.supportedPatterns : []);
    } finally {
      if (seq === requestSeq.current) setAsking(false);
    }
  }

  function handleAsk(event) {
    event.preventDefault();
    submitQuestion(textareaRef.current?.value);
  }

  function handleComposerKeyDown(event) {
    // Enter sends, Shift+Enter makes a newline — the convention every chat
    // composer sets, and the reason a multi-line box does not trap the keyboard.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitQuestion(event.target.value);
    }
  }

  function askSuggestion(suggestion) {
    // A suggestion is a complete question, so it asks immediately and clears the
    // composer rather than parking the text for a second click.
    setQuestion('');
    submitQuestion(suggestion);
  }

  function toggleEvidence(historyId) {
    setExpandedEvidence((current) => {
      const next = new Set(current);
      if (next.has(historyId)) next.delete(historyId);
      else next.add(historyId);
      return next;
    });
  }

  function clearConversation() {
    requestSeq.current += 1; // discard any in-flight answer
    setHistory([]);
    setAsking(false);
    setAskError('');
    setSupportedPatterns([]);
    setExpandedEvidence(new Set());
    setCopiedId(null);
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

  // Oldest first, so the thread reads top-to-bottom like a conversation and the
  // newest turn sits at the bottom next to the composer.
  const turns = [...history].reverse();
  const filtersActive = isFilterSpecActive(filters);

  return (
    <div className="ask-page">
      <header className="ask-heading">
        <div className="ask-heading-main">
          <Link className="back-link" to={`/datasets/${datasetId}`}>← Dataset overview</Link>
          <div className="eyebrow ask-eyebrow">INSIGHTAI · DETERMINISTIC ANALYSIS</div>
          <h1>Ask VOZINSIGHT</h1>
          <p>Questions about <strong>{dataset.name}</strong> · {dataset.rowCount.toLocaleString()} rows</p>
        </div>
        <Link className="secondary-button ask-profile-link" to={`/datasets/${datasetId}/dashboard`}>Open VisualIQ</Link>
      </header>

      <div className="ask-context-bar">
        <FilterBar
          columns={columns}
          filters={filters}
          onChange={(next) => setFilters(next)}
          onClear={() => setFilters(createEmptyFilterSpec())}
        />
        {columnsError && <p className="ask-error-message" role="alert">{columnsError}</p>}
        {filtersActive && (
          <p className="ask-filter-note">InsightAI answers are calculated from the rows matching the active filters.</p>
        )}
      </div>

      <section className="ask-thread-wrap" aria-label="Conversation">
        <div className="ask-thread-toolbar">
          <span className="ask-thread-count">{history.length ? `${history.length} ${history.length === 1 ? 'question' : 'questions'} this session` : 'New conversation'}</span>
          <button type="button" className="secondary-button ask-clear" onClick={clearConversation} disabled={history.length === 0}>
            Clear conversation
          </button>
        </div>
        <div className="ask-thread" ref={threadRef} role="log" aria-live="polite" aria-label="Question and answer thread">
          {turns.length === 0 ? (
            <div className="ask-empty">
              <div className="ask-empty-mark" aria-hidden="true">?</div>
              <h2>Ask a question about this dataset</h2>
              <p>Answers are calculated from the stored rows only. Pick a suggestion below or type your own question.</p>
            </div>
          ) : turns.map((item) => {
            const expanded = expandedEvidence.has(item.historyId);
            const evidenceId = `ask-evidence-${item.historyId}`;
            return (
              <article className="ask-turn" key={item.historyId}>
                <div className="ask-message ask-message-question">
                  <span className="ask-message-role">You</span>
                  <p>{item.question}</p>
                </div>
                <div className="ask-message ask-message-answer">
                  <span className="ask-message-role">InsightAI</span>
                  <div className="ask-answer-copy"><p>{item.answer}</p></div>
                  <ResultCard result={item.result} />
                  <div className="ask-message-actions">
                    <CopyButton text={item.answer} id={item.historyId} copiedId={copiedId} onCopied={setCopiedId} />
                    <button
                      type="button"
                      className="ask-evidence-toggle"
                      aria-expanded={expanded}
                      aria-controls={evidenceId}
                      onClick={() => toggleEvidence(item.historyId)}
                    >
                      {expanded ? 'Hide calculation' : 'How it was calculated'}
                    </button>
                  </div>
                  {/*
                    The wrapper stays mounted so `aria-controls` always resolves,
                    but the evidence itself is only rendered when expanded — a
                    hidden-but-present section would still be found by a query and
                    make the collapse test pass against nothing.
                  */}
                  <div className="ask-evidence" id={evidenceId} hidden={!expanded}>
                    {expanded && <CalculationDetails data={item} />}
                  </div>
                </div>
              </article>
            );
          })}
          {asking && (
            <div className="ask-turn ask-turn-pending" role="status">
              <span className="ask-loading-dots" aria-hidden="true"><i /><i /><i /></span>
              <span className="ask-loading-dots-label">Calculating from stored rows…</span>
            </div>
          )}
        </div>
      </section>

      <section className="ask-composer">
        {suggestions.length > 0 && (
          <div className="ask-suggestion-list" aria-label="Suggested questions">
            {suggestions.map((suggestion) => (
              <button type="button" key={suggestion} onClick={() => askSuggestion(suggestion)}>{suggestion}</button>
            ))}
          </div>
        )}
        <form onSubmit={handleAsk} className="ask-composer-form">
          <label className="ask-question-label" htmlFor="insight-question">Your question</label>
          <textarea
            id="insight-question"
            ref={textareaRef}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Ask a question about this dataset…"
            maxLength={300}
            rows={3}
            required
            enterKeyHint="send"
            aria-describedby="ask-character-count"
          />
          <div className="ask-submit-row">
            <span id="ask-character-count">{question.length}/300</span>
            <button className="primary-button ask-submit-button" type="submit" disabled={!question.trim()}>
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
    </div>
  );
}
