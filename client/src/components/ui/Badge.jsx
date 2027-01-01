/**
 * A small status/label pill.
 *
 * Tone is semantic rather than decorative: `success` for a healthy state,
 * `warning` for something that needs attention, `error` for a failure, and
 * `analytics` for a computed figure. Callers should not pick a tone because it
 * looks nice next to the surrounding colour.
 */
const TONES = {
  neutral: 'badge-neutral',
  primary: 'badge-primary',
  brand: 'badge-brand',
  analytics: 'badge-analytics',
  success: 'badge-success',
  warning: 'badge-warning',
  error: 'badge-error',
};

export default function Badge({ tone = 'neutral', className = '', children, ...rest }) {
  return (
    <span className={`badge ${TONES[tone] || TONES.neutral}${className ? ` ${className}` : ''}`} {...rest}>
      {children}
    </span>
  );
}
