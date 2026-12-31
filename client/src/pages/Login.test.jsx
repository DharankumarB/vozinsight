import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Login from './Login.jsx';
import { getGoogleClientId, isGoogleSignInEnabled } from '../services/googleSignIn.js';

/**
 * The Login page.
 *
 * The interesting behaviour here is what is *not* rendered: Google sign-in is
 * offered only when a client id is configured, so a deployment without it shows
 * exactly the password form it always did — no dead button, and no third-party
 * script fetched for a feature that is switched off.
 */

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: () => ({
    login: vi.fn(),
    loginWithGoogle: vi.fn(),
  }),
}));

// A complete mock: the component imports three names and all three must exist,
// otherwise the auto-mock returns `undefined` and the promise chain throws.
vi.mock('../services/googleSignIn.js', () => ({
  getGoogleClientId: vi.fn(() => ''),
  isGoogleSignInEnabled: vi.fn(() => false),
  // Resolves to a cleanup function, which is what the real one returns.
  renderGoogleButton: vi.fn(() => Promise.resolve(() => {})),
}));

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Login />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('Login page', () => {
  it('always offers the password form', () => {
    renderLogin();

    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back.' })).toBeTruthy();
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeTruthy();
  });

  it('does not offer Google sign-in when no client id is configured', () => {
    isGoogleSignInEnabled.mockReturnValue(false);
    getGoogleClientId.mockReturnValue('');

    renderLogin();

    // No divider, no Google container: the page is unchanged from before.
    expect(screen.queryByText('or')).toBeNull();
    expect(document.querySelector('.google-signin')).toBeNull();
  });

  it('offers Google sign-in once a client id is configured', () => {
    isGoogleSignInEnabled.mockReturnValue(true);
    getGoogleClientId.mockReturnValue('123-abc.apps.googleusercontent.com');

    renderLogin();

    expect(screen.getByText('or')).toBeTruthy();
    expect(document.querySelector('.google-signin')).toBeTruthy();
  });

  it('keeps the existing account-creation link', () => {
    renderLogin();

    expect(screen.getByRole('link', { name: 'Create an account' })).toBeTruthy();
  });
});
