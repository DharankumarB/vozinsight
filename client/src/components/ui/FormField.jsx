import { forwardRef, useId } from 'react';

/**
 * The canonical labelled form control.
 *
 * The auth pages wrapped each input in a `<label>` and relied on *implicit*
 * association. That works, but it gives nowhere to hang a hint or an error
 * message, so the label text and any explanation were visually adjacent without
 * being programmatically related — a screen reader announced "Email address,
 * edit text" and nothing about the password rules.
 *
 * This renders the association explicitly:
 *
 *   <label htmlFor={id}>Email address</label>
 *   <input id={id} aria-describedby={hintId} />
 *   <small id={hintId}>At least 8 characters…</small>
 *
 * so `aria-describedby` points at a real element and the hint is announced with
 * the field. `useId` keeps the generated id stable across server and client
 * renders and unique when the same form appears twice on a page.
 *
 * Every other prop is spread onto the input untouched, which is the point: the
 * existing `maxLength`, `pattern`, `minLength`, `required`, `autoComplete`,
 * `type`, `value` and `onChange` contracts are preserved exactly. This is a
 * presentational wrapper, not a form library, and it deliberately does not
 * manage state or validation.
 */
const FormField = forwardRef(function FormField(
  {
    label,
    name,
    id,
    hint,
    /** String renders a message and sets aria-invalid; boolean only flags the field. */
    error,
    className = '',
    inputClassName = '',
    children,
    ...inputProps
  },
  ref,
) {
  const generatedId = useId();
  const fieldId = id || name || generatedId;
  const hintId = hint ? `${fieldId}-hint` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;

  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const invalid = error === true || (typeof error === 'string' && error.length > 0);

  return (
    <div className={`form-field ${className}`.trim()}>
      <label htmlFor={fieldId}>{label}</label>

      {children ? (
        // Lets a caller supply a non-<input> control (a select, a textarea, a
        // custom widget) while keeping the same label and description wiring.
        children({
          id: fieldId,
          'aria-describedby': describedBy,
          'aria-invalid': invalid || undefined,
          ref,
        })
      ) : (
        <input
          {...inputProps}
          ref={ref}
          id={fieldId}
          className={inputClassName}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        />
      )}

      {hint && <small id={hintId} className="form-field-hint">{hint}</small>}

      {typeof error === 'string' && error && (
        <small id={errorId} className="form-field-error" role="alert">{error}</small>
      )}
    </div>
  );
});

export default FormField;
