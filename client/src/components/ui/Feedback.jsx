/**
 * Loading and empty-state primitives.
 *
 * Every one of these existed as an ad-hoc block of markup in several pages, each
 * with slightly different spacing and a slightly different grey. They are pulled
 * together here so a skeleton in DataCore looks like a skeleton in VisualIQ.
 */

/** A shimmering placeholder block. Width/height accept any CSS length. */
export function Skeleton({ width = '100%', height = 14, radius = 6, className = '', style, ...rest }) {
  return (
    <span
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
      {...rest}
    />
  );
}

/**
 * A row of skeleton lines, for a paragraph-shaped placeholder.
 * `lines` controls how many; the last line is shortened so the block reads as
 * text rather than as a bar chart.
 */
export function SkeletonText({ lines = 3, className = '' }) {
  return (
    <span className={`skeleton-text${className ? ` ${className}` : ''}`} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} height={12} width={i === lines - 1 ? '62%' : '100%'} />
      ))}
    </span>
  );
}

/**
 * An indeterminate progress indicator with an accessible name.
 *
 * The label is visually hidden but present for screen readers, and the element
 * carries `role="status"` so the announcement is not tied to focus.
 */
export function Spinner({ label = 'Loading', size = 16, className = '' }) {
  return (
    <span className={`spinner-wrap${className ? ` ${className}` : ''}`} role="status" aria-live="polite">
      <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * A full empty state: what is missing, and what to do about it.
 *
 * `action` is a node (usually a Button or a Link) so the empty state can offer
 * the way forward rather than only describing the absence.
 */
export function EmptyState({ icon, title, description, action, className = '' }) {
  // The heading and copy are real `h3`/`p` elements so the existing
  // `.empty-state h3` / `.empty-state p` rules keep applying; the extra classes
  // only add what those rules do not cover.
  return (
    <div className={`empty-state${className ? ` ${className}` : ''}`}>
      {icon ? <div className="empty-state-icon" aria-hidden="true">{icon}</div> : null}
      {title ? <h3 className="empty-state-title">{title}</h3> : null}
      {description ? <p className="empty-state-description">{description}</p> : null}
      {action ? <div className="empty-state-action">{action}</div> : null}
    </div>
  );
}

/**
 * An inline error with a retry affordance.
 *
 * `role="alert"` makes a failed load announce itself; without it a user who is
 * not looking at the screen has no way to know the panel did not populate.
 */
export function InlineError({ message, onRetry, retryLabel = 'Try again', className = '' }) {
  return (
    <div className={`inline-error${className ? ` ${className}` : ''}`} role="alert">
      <span className="inline-error-message">{message}</span>
      {onRetry ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
