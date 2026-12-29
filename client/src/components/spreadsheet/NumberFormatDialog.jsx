import { useCallback, useMemo, useState } from 'react';

import {
  CURRENCY_POSITIONS,
  LOCALES,
  LOCALE_TAGS,
  NEGATIVE_STYLES,
  SUPPORTED_TOKENS,
  ZERO_STYLES,
  previewCustomPattern,
  validateCustomPattern,
} from './numberFormat.js';

/**
 * The custom number format dialog.
 *
 * A custom pattern is the only place in the grid where a user can type something
 * that has to be refused, so the dialog validates on every keystroke and renders
 * the same sample values the format will really be applied to. The Apply button
 * is disabled while the pattern is invalid, and the reason is shown in place
 * rather than in a toast that disappears.
 *
 * It is its own component so it can be tested on its own: the validation, the
 * preview and the disabled state are all things a browser test is a poor way to
 * check, and a render-time crash here took the whole dialog down.
 */
export default function NumberFormatDialog({ dialog, onApply, onCancel }) {
  const [pattern, setPattern] = useState(dialog?.pattern || '#,##0.00');
  const [negative, setNegative] = useState(dialog?.negative || 'minus');
  const [zero, setZero] = useState(dialog?.zero || 'zero');
  const [locale, setLocale] = useState(dialog?.locale || 'en-IN');
  const [position, setPosition] = useState(dialog?.position || 'prefix');

  const validation = useMemo(() => validateCustomPattern(pattern), [pattern]);
  const previews = useMemo(() => previewCustomPattern(pattern), [pattern]);

  const submit = useCallback(() => {
    if (!validation.ok) return;
    // Only the properties the user actually chose are sent: a default is a
    // default, and writing `locale: 'en-IN'` on every custom format would make
    // a later change to the default impossible to roll out.
    const format = { category: 'custom', pattern: pattern.trim() };
    if (negative && negative !== 'minus') format.negative = negative;
    if (zero && zero !== 'zero') format.zero = zero;
    if (locale && locale !== 'en-IN') format.locale = locale;
    if (position && position !== 'prefix') format.position = position;
    onApply(format);
  }, [validation.ok, pattern, negative, zero, locale, position, onApply]);

  return (
    <div className="sheet-dialog-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="sheet-dialog sheet-dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="number-format-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') submit();
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h2 id="number-format-title">Custom number format</h2>

        <label className="sheet-dialog-field">
          <span>Pattern</span>
          <input
            type="text"
            className="sheet-dialog-input"
            value={pattern}
            onChange={(event) => setPattern(event.target.value)}
            placeholder="#,##0.00"
            aria-label="Custom number format pattern"
            aria-invalid={!validation.ok}
            autoFocus
          />
        </label>

        <div className="sheet-dialog-row">
          <label className="sheet-dialog-field">
            <span>Negative</span>
            <select
              className="sheet-dialog-input"
              value={negative}
              onChange={(event) => setNegative(event.target.value)}
              aria-label="Negative number style"
            >
              {NEGATIVE_STYLES.map((style) => (
                <option key={style} value={style}>{style}</option>
              ))}
            </select>
          </label>
          <label className="sheet-dialog-field">
            <span>Zero</span>
            <select
              className="sheet-dialog-input"
              value={zero}
              onChange={(event) => setZero(event.target.value)}
              aria-label="Zero number style"
            >
              {ZERO_STYLES.map((style) => (
                <option key={style} value={style}>{style}</option>
              ))}
            </select>
          </label>
          <label className="sheet-dialog-field">
            <span>Locale</span>
            <select
              className="sheet-dialog-input"
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
              aria-label="Number format locale"
            >
              {LOCALE_TAGS.map((tag) => (
                <option key={tag} value={tag}>{LOCALES[tag].label}</option>
              ))}
            </select>
          </label>
          <label className="sheet-dialog-field">
            <span>Symbol position</span>
            <select
              className="sheet-dialog-input"
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              aria-label="Currency symbol position"
            >
              {CURRENCY_POSITIONS.map((style) => (
                <option key={style} value={style}>{style}</option>
              ))}
            </select>
          </label>
        </div>

        {validation.ok ? (
          <div className="number-format-preview">
            <span className="number-format-preview-title">Preview</span>
            <ul className="number-format-preview-list">
              {previews.map((entry, index) => (
                <li key={`${entry.value}-${index}`}>
                  <span className="number-format-preview-value">{String(entry.value)}</span>
                  <span className="number-format-preview-result">{entry.rendered}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="sheet-dialog-error" role="alert">{validation.error}</p>
        )}

        <details className="number-format-help">
          <summary>Tokens</summary>
          {/* SUPPORTED_TOKENS is keyed by token kind, not an array: mapping it
              directly would throw while rendering the dialog. */}
          <ul className="number-format-token-list">
            {Object.entries(SUPPORTED_TOKENS).map(([kind, description]) => (
              <li key={kind}>
                <code>{kind}</code>
                <span>{description}</span>
              </li>
            ))}
          </ul>
          <p className="number-format-help-note">
            Sections are separated by <code>;</code> in the order positive; negative; zero; text.
            Literal text is wrapped in quotes, and conditions use brackets such as
            {' '}<code>[&gt;1000]</code>.
          </p>
        </details>

        <div className="sheet-dialog-actions">
          <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-button" onClick={submit} disabled={!validation.ok}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
