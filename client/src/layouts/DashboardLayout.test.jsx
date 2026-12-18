import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import DashboardLayout from './DashboardLayout.jsx';
import { AuthContext } from '../context/AuthContext.jsx';

afterEach(cleanup);

function renderLayout(initialPath = '/') {
  const logout = vi.fn().mockResolvedValue(undefined);
  render(
    <AuthContext.Provider value={{ user: { name: 'Riley Chen', email: 'riley@example.com' }, logout }}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes><Route element={<DashboardLayout />}>
          <Route path="/" element={<h1>Overview</h1>} />
          <Route path="/about" element={<h1>About page</h1>} />
        </Route></Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return { logout };
}

describe('DashboardLayout profile menu', () => {
  it('labels the About route in the workspace breadcrumb', () => {
    renderLayout('/about');
    expect(screen.getByText('About VOZINSIGHT')).toBeTruthy();
  });

  it('opens by click, exposes profile actions, and returns focus after Escape', () => {
    renderLayout();
    const trigger = screen.getByRole('button', { name: 'Open profile menu for Riley Chen' });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByText('riley@example.com')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'View Profile' }).getAttribute('href')).toBe('/profile');
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'View Profile' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on outside click and supports arrow key navigation', () => {
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Open profile menu for Riley Chen' }));
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'View Profile' }), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit Profile' }));
    fireEvent.mouseDown(screen.getByRole('heading', { name: 'Overview' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps sign out available in the profile menu', () => {
    const { logout } = renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Open profile menu for Riley Chen' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign Out' }));
    expect(logout).toHaveBeenCalledOnce();
  });
});
