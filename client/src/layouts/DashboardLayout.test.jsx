import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import DashboardLayout from './DashboardLayout.jsx';
import { AuthContext } from '../context/AuthContext.jsx';

afterEach(cleanup);

/*
  The collapse flag is persisted, so a test that clicks "Collapse sidebar" leaves
  the shell collapsed for every test after it. That is not a leak in the
  component — it is the feature working — but it makes the assertions depend on
  execution order, which is how a suite starts passing for the wrong reason.
*/
beforeEach(() => {
  try { window.localStorage.removeItem('vozinsight.sidebarCollapsed'); }
  catch { /* localStorage is unavailable in some jsdom configurations */ }
});

function renderLayout(initialPath = '/') {
  const logout = vi.fn().mockResolvedValue(undefined);
  render(
    <AuthContext.Provider value={{ user: { name: 'Riley Chen', email: 'riley@example.com' }, logout }}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes><Route element={<DashboardLayout />}>
          <Route path="/" element={<h1>Overview</h1>} />
          <Route path="/profile" element={<h1>Your profile</h1>} />
          <Route path="/profile/edit" element={<h1>Edit profile</h1>} />
          <Route path="/about" element={<h1>About page</h1>} />
        </Route></Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return { logout };
}

describe('DashboardLayout profile menu', () => {
  it('names the section the route belongs to, not the page heading', () => {
    // The old breadcrumb computed 'Overview' for every path except /about, so
    // /profile and /profile/edit both announced "Overview". A section name has
    // to be right for every route, and it must not restate the <h1> below it.
    //
    // Scoped to the topbar's own element: the sidebar also has an "Overview" nav
    // item, so a page-wide text query cannot tell the two apart.
    renderLayout('/profile');
    expect(document.querySelector('.topbar-context').textContent).toBe('Account');
    cleanup();

    renderLayout('/about');
    expect(document.querySelector('.topbar-context').textContent).toBe('Company');
    // The old breadcrumb's wording is gone, and with it the claim that /profile
    // was the overview.
    expect(screen.queryByText('About VOZINSIGHT')).toBeNull();
  });

  it('marks the active destination, and keeps the parent active on a child route', () => {
    renderLayout('/');
    expect(screen.getByRole('link', { name: 'Overview' }).className).toContain('active');
    // `/` must not stay active on every other route — that is the bug a
    // `to="/"` NavLink without `end` produces.
    expect(screen.getByRole('link', { name: 'About' }).className).not.toContain('active');
    cleanup();

    // `/profile/edit` is an action within Profile, so Profile is the active
    // destination and the route still has somewhere to be.
    renderLayout('/profile/edit');
    expect(screen.getByRole('link', { name: 'Profile' }).className).toContain('active');
    expect(screen.getByRole('link', { name: 'Overview' }).className).not.toContain('active');
  });

  it('never claims a connection state it does not measure', () => {
    // A green dot next to "Local environment" reads as live status. Nothing in
    // the application measured it, so it was a hardcoded claim wearing the
    // costume of a measurement.
    renderLayout();
    expect(screen.queryByText(/Local environment/i)).toBeNull();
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

  it('keeps About out of the account menu, where it is now navigation', () => {
    // About is product information, not account management. It moved to the
    // sidebar, and leaving it in both places would announce the same destination
    // twice in two menus.
    renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Open profile menu for Riley Chen' }));
    expect(screen.queryByRole('menuitem', { name: /About/ })).toBeNull();
    // ...and it is still reachable, from the navigation.
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'About' }).getAttribute('href')).toBe('/about');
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
          <Route path="/profile" element={<h1>Your profile</h1>} />
          <Route path="/profile/edit" element={<h1>Edit profile</h1>} />
          <Route path="/about" element={<h1>About page</h1>} />
        </Route></Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return { logout };
}

/**
 * The sidebar's navigation.
 *
 * The rail used to hold a single destination, so the only way to reach Profile
 * or About was the account dropdown. These assertions pin the destinations, the
 * icons, and the collapsed rail's accessible name — the three things a restyle
 * of the shell is most likely to drop.
 */
describe('DashboardLayout sidebar navigation', () => {
  afterEach(cleanup);

  it('lists every workspace destination, each with a real destination', () => {
    mockMatchMedia(false);
    renderMobileLayout();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    const expected = [
      ['Overview', '/'],
      ['Profile', '/profile'],
      ['About', '/about'],
    ];
    for (const [label, href] of expected) {
      const link = nav.querySelector(`a[href="${href}"]`);
      expect(link, `${label} must be in the navigation`).toBeTruthy();
      expect(link.textContent).toContain(label);
    }
  });

  it('gives every nav item an accessible name from its label, not its icon', () => {
    // The icon is `aria-hidden`, so the clipped `.nav-label` is what a screen
    // reader reads. If the label were ever hidden with `display: none` the item
    // would be left with an icon and no name at all.
    mockMatchMedia(false);
    renderMobileLayout();
    for (const label of ['Overview', 'Profile', 'About']) {
      const link = screen.getByRole('link', { name: label });
      const icon = link.querySelector('svg');
      expect(icon, `${label} must carry an icon`).toBeTruthy();
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(link.querySelector('.nav-label')).toBeTruthy();
    }
  });

  it('keeps the accessible name and the tooltip when the rail is collapsed', () => {
    // Collapsing hides the label visually. It must not remove it from the
    // accessible name computation, and the `title` is what gives a pointer user
    // the same information in the 72px rail.
    mockMatchMedia(false);
    renderMobileLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

    for (const label of ['Overview', 'Profile', 'About']) {
      const link = screen.getByRole('link', { name: label });
      expect(link.getAttribute('title')).toBe(label);
      expect(link.querySelector('.nav-label')).toBeTruthy();
    }
    expect(document.querySelector('.app-shell').className).toContain('sidebar-collapsed');
  });

  it('gives the collapsed rail a tooltip that opens on focus, not only on hover', () => {
    // `title` was the only thing carrying the label in the 72px rail, and `title`
    // never appears on a touch device and cannot be triggered by a keyboard. The
    // Tooltip primitive opens on focus as well as hover and is wired with
    // `aria-describedby`.
    mockMatchMedia(false);
    renderMobileLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

    const link = screen.getByRole('link', { name: 'Overview' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(link);
    expect(screen.getByRole('tooltip').textContent).toBe('Overview');
    fireEvent.blur(link);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('does not add a tooltip when the labels are already visible', () => {
    // A tooltip on top of a visible label is noise, and it would put a focus
    // handler on every link in the expanded rail for no reason.
    mockMatchMedia(false);
    renderMobileLayout();
    fireEvent.focus(screen.getByRole('link', { name: 'Overview' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('does not add a tooltip in the mobile drawer, where the labels are visible', () => {
    // The collapse flag is persisted from a desktop session, so `sidebarCollapsed`
    // can be true on a phone — but the drawer is a full-width column with visible
    // labels, not a rail.
    mockMatchMedia(true);
    window.localStorage.setItem('vozinsight.sidebarCollapsed', 'true');
    renderMobileLayout();
    window.localStorage.removeItem('vozinsight.sidebarCollapsed');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    fireEvent.focus(screen.getByRole('link', { name: 'Overview' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('persists the collapse choice, so a returning user does not re-collapse', () => {
    mockMatchMedia(false);
    window.localStorage.removeItem('vozinsight.sidebarCollapsed');
    renderMobileLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(window.localStorage.getItem('vozinsight.sidebarCollapsed')).toBe('true');
    window.localStorage.removeItem('vozinsight.sidebarCollapsed');
  });
});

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

  it('moves focus into the drawer when it opens', () => {
    // Without this the first Tab after opening goes to the topbar button that
    // opened it, and a keyboard user tabs through the whole page behind the
    // scrim before reaching the menu they just opened.
    mockMatchMedia(true);
    renderMobileLayout();
    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    toggle.focus();

    fireEvent.click(toggle);

    const aside = document.querySelector('.sidebar');
    expect(aside.contains(document.activeElement), 'focus must land inside the drawer').toBe(true);
    expect(document.activeElement).toBe(aside.querySelector('a[href]'));
  });

  it('traps Tab inside the drawer, in both directions', () => {
    mockMatchMedia(true);
    renderMobileLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const aside = document.querySelector('.sidebar');
    const focusable = [...aside.querySelectorAll('a[href]')];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    // Tab from the last control wraps to the first rather than escaping onto the
    // page behind the scrim.
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from the first wraps to the last.
    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('returns focus to the toggle when the drawer closes', () => {
    mockMatchMedia(true);
    renderMobileLayout();
    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    toggle.focus();
    fireEvent.click(toggle);
    expect(document.querySelector('.sidebar').contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('button', { name: 'Close sidebar' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('returns focus to the toggle when a navigation closes the drawer', () => {
    // Closing on navigation is not the same as closing by hand: the link the
    // user activated has just been translated off-screen, so leaving focus on it
    // would strand a keyboard user on an element they cannot see.
    mockMatchMedia(true);
    renderMobileLayout();
    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    toggle.focus();
    fireEvent.click(toggle);

    fireEvent.click(screen.getByRole('link', { name: 'About VozLook Studios' }));

    expect(document.activeElement).toBe(toggle);
  });

  it('takes the closed drawer out of the tab order on a phone', () => {
    // A drawer that is translated off-screen but still focusable lets a keyboard
    // user tab into navigation they cannot see.
    mockMatchMedia(true);
    renderMobileLayout();
    const aside = document.querySelector('.sidebar');
    expect(aside.hasAttribute('inert')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(aside.hasAttribute('inert')).toBe(false);
  });

  it('leaves the desktop sidebar in the tab order, because it is always visible', () => {
    mockMatchMedia(false);
    renderMobileLayout();
    expect(document.querySelector('.sidebar').hasAttribute('inert')).toBe(false);
  });
});
