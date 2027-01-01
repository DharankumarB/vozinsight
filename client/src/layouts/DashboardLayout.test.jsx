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

/**
 * Mobile drawer behaviour.
 *
 * These are the fixes that came out of the responsive audit: the toggle has to
 * describe what it actually does, the page behind the drawer must not scroll,
 * Escape must dismiss it, and it must close when the route changes. They are
 * asserted here because a restyle of the shell is exactly the kind of change
 * that quietly drops them.
 */
function mockMatchMedia(matches) {
  const listeners = new Set();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: (_type, cb) => listeners.add(cb),
    removeEventListener: (_type, cb) => listeners.delete(cb),
    addListener: (cb) => listeners.add(cb),
    removeListener: (cb) => listeners.delete(cb),
    dispatchEvent: () => false,
  }));
  return listeners;
}

function renderMobileLayout() {
  const logout = vi.fn().mockResolvedValue(undefined);
  render(
    <AuthContext.Provider value={{ user: { name: 'Riley Chen', email: 'riley@example.com' }, logout }}>
      <MemoryRouter initialEntries={['/']}>
        <Routes><Route element={<DashboardLayout />}>
          <Route path="/" element={<h1>Overview</h1>} />
          <Route path="/about" element={<h1>About page</h1>} />
        </Route></Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return { logout };
}

describe('DashboardLayout mobile drawer', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('names the toggle for what it does on a phone, not for the desktop collapse', () => {
    mockMatchMedia(true);
    renderMobileLayout();
    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('app-navigation');
  });

  it('opens, locks the page behind it, and reports the expanded state', () => {
    mockMatchMedia(true);
    renderMobileLayout();

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));

    const toggle = screen.getByRole('button', { name: 'Close navigation menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    // The backdrop is what makes the drawer dismissable by tapping outside it.
    expect(screen.getByRole('button', { name: 'Close sidebar' })).toBeTruthy();
  });

  it('restores scrolling when the drawer closes', () => {
    mockMatchMedia(true);
    renderMobileLayout();
    document.body.style.overflow = 'scroll';

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.body.style.overflow).toBe('scroll');
    expect(screen.queryByRole('button', { name: 'Close sidebar' })).toBeNull();
  });

  it('closes when the route changes', () => {
    mockMatchMedia(true);
    renderMobileLayout();

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(screen.getByRole('button', { name: 'Close sidebar' })).toBeTruthy();

    // The company lockup links to /about, which is a real navigation.
    fireEvent.click(screen.getByRole('link', { name: 'About VozLook Studios' }));
    expect(screen.queryByRole('button', { name: 'Close sidebar' })).toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('keeps the desktop collapse wording when not on a phone', () => {
    mockMatchMedia(false);
    renderMobileLayout();
    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});
