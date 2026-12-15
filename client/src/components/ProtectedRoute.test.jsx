import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ProtectedRoute from './ProtectedRoute.jsx';
import { AuthContext } from '../context/AuthContext.jsx';

describe('ProtectedRoute', () => {
  it('redirects to login after the session is cleared by logout', () => {
    render(
      <AuthContext.Provider value={{ status: 'anonymous', user: null }}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route
              path="/"
              element={<ProtectedRoute><h1>Private dashboard</h1></ProtectedRoute>}
            />
            <Route path="/login" element={<h1>Sign in</h1>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Private dashboard' })).toBeNull();
  });
});
