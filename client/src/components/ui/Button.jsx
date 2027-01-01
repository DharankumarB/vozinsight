import { forwardRef } from 'react';

/**
 * The single button primitive.
 *
 * `type` defaults to `"button"` rather than inheriting the browser default of
 * `"submit"`. A `<button>` with no type inside a form submits it, which is how
 * "Cancel" buttons accidentally save records; callers that genuinely want a
 * submit pass `type="submit"` explicitly.
 *
 * `variant` maps onto the `.btn-*` skins. The legacy `.primary-button` /
 * `.secondary-button` / `.danger-button` classes now resolve to the same skins,
 * so migrating a call site is a rename and not a restyle.
 */
const VARIANTS = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  danger: 'btn-danger',
};

const Button = forwardRef(function Button(
  {
    variant = 'secondary',
    size,
    iconOnly = false,
    block = false,
    className = '',
    type = 'button',
    children,
    ...rest
  },
  ref,
) {
  const classes = ['btn', VARIANTS[variant] || VARIANTS.secondary];
  if (size) classes.push(`btn-${size}`);
  if (iconOnly) classes.push('btn-icon');
  if (block) classes.push('btn-block');
  if (className) classes.push(className);

  return (
    <button ref={ref} type={type} className={classes.join(' ')} {...rest}>
      {children}
    </button>
  );
});

export default Button;
