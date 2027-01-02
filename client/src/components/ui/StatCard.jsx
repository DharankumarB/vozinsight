/**
 * A labelled statistic: one value, one caption.
 *
 * This replaces two separate implementations that had drifted apart while doing
 * the same job — `.report-stat` (8 uses, on the report page) and
 * `.profile-overview-card` (6 uses, on DataCore). They disagreed on almost
 * everything: one sat on `--surface-2` with a violet border and a cyan value, the
 * other on `--surface-1` with a neutral border and a white value; one used a
 * 7px radius that matched no token, the other `--radius-md`; one set its caption
 * in uppercase micro-type, the other in sentence case.
 *
 * Two components that should look like one family, maintained separately, is how
 * a design system quietly stops being one. The differences that were *intentional*
 * are expressed as a `tone`; the rest is now shared.
 *
 * The value uses tabular figures, so a column of these aligns digit for digit —
 * which is the whole point of showing numbers side by side.
 */
export default function StatCard({
  label,
  value,
  /** Renders inside the value, e.g. " / 100". */
  suffix,
  /** `neutral` for overview grids, `accent` for report/analytical figures. */
  tone = 'neutral',
  /** `date` and `category` are not numbers, so they must not be truncated as one. */
  variant,
  className = '',
}) {
  const valueClass = [
    'stat-card-value',
    variant ? `stat-card-value-${variant}` : '',
  ].filter(Boolean).join(' ');

  return (
    <article className={`stat-card stat-card-${tone} ${className}`.trim()}>
      <span className="stat-card-label">{label}</span>
      <strong className={valueClass}>
        {value}
        {suffix ? <small>{suffix}</small> : null}
      </strong>
    </article>
  );
}
