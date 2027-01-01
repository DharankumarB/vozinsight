import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import FormField from './FormField.jsx';

afterEach(cleanup);

describe('FormField', () => {
  it('associates the label with the input so getByLabelText resolves it', () => {
    render(<FormField label="Email address" name="email" />);
    expect(screen.getByLabelText('Email address')).toBeTruthy();
  });

  it('uses the supplied id rather than generating one', () => {
    render(<FormField label="Email address" id="login-email" name="email" />);
    expect(screen.getByLabelText('Email address').id).toBe('login-email');
  });

  it('falls back to the name, then to a generated id', () => {
    render(<FormField label="Email address" name="email" />);
    expect(screen.getByLabelText('Email address').id).toBe('email');
  });

  it('points aria-describedby at a real hint element', () => {
    render(<FormField label="Password" name="password" hint="At least 8 characters." />);
    const input = screen.getByLabelText('Password');
    const hintId = input.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    const hint = document.getElementById(hintId);
    expect(hint).toBeTruthy();
    expect(hint.textContent).toBe('At least 8 characters.');
  });

  it('renders an error message and flags the field invalid', () => {
    render(<FormField label="Password" name="password" error="Passwords do not match." />);
    const input = screen.getByLabelText('Password');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Passwords do not match.');
    // The error is described, not just announced once.
    expect(input.getAttribute('aria-describedby')).toContain('-error');
  });

  it('flags aria-invalid for a boolean error without inventing a message', () => {
    render(<FormField label="Password" name="password" error />);
    const input = screen.getByLabelText('Password');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not set aria-invalid when there is no error', () => {
    render(<FormField label="Email address" name="email" />);
    expect(screen.getByLabelText('Email address').hasAttribute('aria-invalid')).toBe(false);
  });

  it('preserves every input attribute it is given', () => {
    render(
      <FormField
        label="Password"
        name="password"
        type="password"
        required
        maxLength={128}
        minLength={8}
        autoComplete="current-password"
        placeholder="Enter your password"
      />,
    );
    const input = screen.getByLabelText('Password');
    expect(input.type).toBe('password');
    expect(input.required).toBe(true);
    expect(input.getAttribute('maxlength')).toBe('128');
    expect(input.getAttribute('minlength')).toBe('8');
    expect(input.getAttribute('autocomplete')).toBe('current-password');
    expect(input.getAttribute('placeholder')).toBe('Enter your password');
  });

  it('keeps the onChange handler working', () => {
    let seen = '';
    render(<FormField label="Email address" name="email" onChange={(e) => { seen = e.target.value; }} />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    expect(seen).toBe('a@b.co');
  });

  it('forwards a ref so autoFocus and focus management still work', () => {
    const ref = createRef();
    render(<FormField ref={ref} label="Email address" name="email" autoFocus />);
    expect(ref.current).toBe(screen.getByLabelText('Email address'));
    expect(document.activeElement).toBe(ref.current);
  });

  it('lets a caller supply a non-input control through children', () => {
    render(
      <FormField label="Sort order" name="sort" hint="Applies to the table.">
        {({ id, ...rest }) => <select id={id} {...rest}><option>Newest</option></select>}
      </FormField>,
    );
    const select = screen.getByLabelText('Sort order');
    expect(select.tagName).toBe('SELECT');
    expect(select.getAttribute('aria-describedby')).toBe('sort-hint');
  });

  it('gives two fields on one page distinct ids', () => {
    render(
      <>
        <FormField label="Password" name="password" />
        <FormField label="Confirm password" name="confirmPassword" />
      </>,
    );
    const a = screen.getByLabelText('Password');
    const b = screen.getByLabelText('Confirm password');
    expect(a.id).not.toBe(b.id);
  });
});
