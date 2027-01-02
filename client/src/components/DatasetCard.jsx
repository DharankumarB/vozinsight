import { Link } from 'react-router-dom';

/**
 * The upload date, formatted the way the rest of the product formats dates.
 *
 * This moved here from `Dashboard.jsx` with the markup it rendered. A bare
 * `toLocaleDateString()` would have produced "1/2/2027"; the explicit options
 * produce "Jan 2, 2027", which is what the row showed before the card existed.
 * An unparseable date is reported as unavailable rather than rendering
 * "Invalid Date".
 */
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
import { BarChart3, FileSpreadsheet, MessageSquareText, Trash2, Database } from 'lucide-react';
import Tooltip from './ui/Tooltip.jsx';

/**
 * The file type shown on a dataset, derived from its real filename.
 *
 * This used to be the literal string "CSV" on every card. An `.xlsx` upload
 * therefore announced itself as a CSV, which is wrong in the one place a user
 * checks before opening a file — and it was wrong silently, because nothing
 * asserted on the text.
 *
 * The extension is taken from `originalFileName` rather than guessed from the
 * dataset's stored type, because the filename is what the user uploaded and what
 * they will recognise.
 */
export function fileTypeOf(dataset) {
  const name = dataset?.originalFileName || dataset?.name || '';
  const match = /\.([a-z0-9]+)$/i.exec(name);
  const ext = match ? match[1].toUpperCase() : '';
  // Guard against a pathological extension making the badge unreadable.
  return ext && ext.length <= 5 ? ext : 'DATA';
}

/**
 * The four working destinations for one dataset.
 *
 * Every entry points at a route that already exists and already works — these
 * are not new capabilities, they are the ones the product has, surfaced where a
 * user is deciding what to do next. Before this, a dataset row offered only its
 * name and "Delete", so three of the four modules were reachable only by going
 * into DataCore first and finding the link there.
 */
const MODULES = [
  { key: 'datacore', label: 'DataCore', Icon: Database, suffix: '' },
  { key: 'visualiq', label: 'VisualIQ', Icon: BarChart3, suffix: '/dashboard' },
  { key: 'insightai', label: 'InsightAI', Icon: MessageSquareText, suffix: '/ask' },
  { key: 'vozgrid', label: 'VozGrid', Icon: FileSpreadsheet, suffix: '/spreadsheet' },
];

/** A score is only meaningful once the backend has produced one. */
function hasHealthScore(dataset) {
  return Boolean(dataset?.profiledAt) && Number.isFinite(dataset?.healthScore);
}

/**
 * One dataset, presented as a card rather than a table row.
 *
 * A row is the right shape for scanning many similar things; a card is the right
 * shape for one thing a user acts on. Every element here is real data from the
 * dataset — name, file type, row and column counts, health score, upload date —
 * and every control is wired to existing functionality.
 *
 * The health score keeps the exact "Health 87/100" wording the rest of the
 * product uses, and adds a bar beside it. The bar is not decoration: it encodes
 * the same number, so a user scanning a list can compare scores by length
 * without reading four digits.
 */
export default function DatasetCard({ dataset, onDelete, deleting = false }) {
  const fileType = fileTypeOf(dataset);
  const scored = hasHealthScore(dataset);
  const score = scored ? Math.max(0, Math.min(100, dataset.healthScore)) : null;
  // Below 60 the score is worth flagging; the palette already has a token for it.
  const scoreTone = score === null ? '' : score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor';

  return (
    <article className="dataset-card" aria-labelledby={`dataset-${dataset.id}-name`}>
      <header className="dataset-card-head">
        <span className="dataset-card-type" aria-hidden="true">{fileType}</span>
        <div className="dataset-card-title">
          {/*
            The dataset name is the DataCore link. A card's title being its
            primary destination is the convention every card UI follows, and it
            means the largest thing on the card is also the most useful thing to
            click. The four module links below are the explicit shortcuts.

            Its accessible name is the dataset name itself, which is
            unambiguous; the four module links below carry the module name.
          */}
          <Tooltip label={dataset.name} block>
            <h3 id={`dataset-${dataset.id}-name`}>
              <Link to={`/datasets/${dataset.id}`} className="dataset-card-name-link">
                {dataset.name}
              </Link>
            </h3>
          </Tooltip>
          <Tooltip label={dataset.originalFileName} block>
            <p className="dataset-card-file">{dataset.originalFileName}</p>
          </Tooltip>
        </div>
        <span className={`dataset-status dataset-status-${dataset.status}`}>
          {dataset.status}
        </span>
      </header>

      <dl className="dataset-card-facts">
        <div>
          <dt>Rows</dt>
          <dd>{dataset.rowCount.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Columns</dt>
          <dd>{dataset.columns.length.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Health</dt>
          <dd>
            {scored ? (
              <>
                <span className={`dataset-card-score dataset-card-score-${scoreTone}`}>
                  Health {dataset.healthScore}/100
                </span>
                <span className="dataset-card-meter" aria-hidden="true">
                  <span
                    className={`dataset-card-meter-fill dataset-card-meter-${scoreTone}`}
                    style={{ width: `${score}%` }}
                  />
                </span>
              </>
            ) : (
              <span className="dataset-card-pending">Pending</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Uploaded</dt>
          <dd>{formatDate(dataset.createdAt)}</dd>
        </div>
      </dl>

      <footer className="dataset-card-foot">
        <nav className="dataset-card-modules" aria-label={`Open ${dataset.name} in`}>
          {MODULES.map(({ key, label, Icon, suffix }) => (
            <Link
              key={key}
              className="dataset-card-module"
              to={`/datasets/${dataset.id}${suffix}`}
              aria-label={`${label} — ${dataset.name}`}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <button
          type="button"
          className="dataset-delete"
          aria-label={`Delete ${dataset.name}`}
          onClick={() => onDelete(dataset)}
          disabled={deleting}
        >
          <Trash2 size={14} aria-hidden="true" />
          <span>{deleting ? 'Deleting…' : 'Delete'}</span>
        </button>
      </footer>
    </article>
  );
}
