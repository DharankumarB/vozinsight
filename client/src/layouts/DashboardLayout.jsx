import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Info, LayoutDashboard, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { resolveApiAssetUrl } from '../services/api.js';
import Tooltip from '../components/ui/Tooltip.jsx';

/**
 * The workspace's top-level destinations.
 *
 * Three, because three is what the product has: the overview, your own profile,
 * and the About page. `/profile/edit` is deliberately absent — it is an action
 * *within* Profile, not a peer of it, and it stays in the account menu where an
 * action belongs.
 *
 * Before this, the array held one entry and the only way to reach Profile or
 * About was to open the account dropdown. A destination that exists but cannot
 * be found is not a destination; it is a surprise.
 *
 * The icons are the same lucide set the rest of the product uses. The previous
 * `◉` was a text glyph — a different visual language from every other icon on
 * screen, and one that renders at a different weight on every platform.
 */
const navigation = [
  { label: 'Overview', to: '/', icon: LayoutDashboard, end: true },
  { label: 'Profile', to: '/profile', icon: User },
  { label: 'About', to: '/about', icon: Info },
];

/**
 * What the topbar calls the part of the product you are in.
 *
 * This replaces a breadcrumb that computed `'Overview'` for every path except
 * `/about`, so `/profile` and `/profile/edit` both announced "Overview" — wrong,
 * not merely repetitive. It also restated the page's own heading on the routes
 * where it happened to be right.
 *
 * A section name is the useful thing here: the sidebar already says which
 * destination is active, and each page's own `<h1>` says which record you are
 * looking at. The topbar's job is to name the *area*, so a user who has scrolled
 * three screens into a worksheet still knows where they are.
 */
const SECTIONS = [
  { test: (path) => path.startsWith('/datasets/'), label: 'Dataset' },
  { test: (path) => path.startsWith('/profile'), label: 'Account' },
  { test: (path) => path === '/about', label: 'Company' },
  { test: () => true, label: 'Overview' },
];

function sectionOf(pathname) {
  return SECTIONS.find((section) => section.test(pathname)).label;
}

/** Mirrors the browser's own tab order, as `DialogShell` does. */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableWithin(node) {
  return [...node.querySelectorAll(FOCUSABLE)].filter((el) => {
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return window.localStorage.getItem('vozinsight.sidebarCollapsed') === 'true'; }
    catch { return false; }
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  /**
   * Whether the sidebar is currently an off-canvas drawer rather than a fixed
   * column — the same breakpoint the stylesheet uses.
   *
   * The toggle has to describe what it actually does, and on a phone it opens a
   * drawer while on a desktop it collapses a column. Reading the media query here
   * is what lets one button carry the right name and the right expanded state at
   * both sizes; before this it always announced "collapse sidebar" and reported
   * the desktop collapse flag even on a phone, where that flag means nothing.
   */
  const [isMobile, setIsMobile] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches
  ));
  const section = sectionOf(location.pathname);
  /**
   * Whether the rail is currently showing icons only.
   *
   * The persisted collapse flag means "narrow rail" on a laptop and nothing at
   * all on a phone, where the stylesheet resets the rail to a full-width drawer.
   * Wrapping the links in a tooltip therefore has to follow the *rendered* state,
   * not the flag, or a phone would get a tooltip on top of a visible label.
   */
  const railCollapsed = sidebarCollapsed && !isMobile;
  const profileMenuRef = useRef(null);
  const profileTriggerRef = useRef(null);
  const sidebarRef = useRef(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const closeOutside = (event) => {
      if (!profileMenuRef.current?.contains(event.target)) setProfileMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false);
        profileTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('touchstart', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    profileMenuRef.current?.querySelector('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('touchstart', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileMenuOpen]);

  useEffect(() => setProfileMenuOpen(false), [location.pathname]);

  /**
   * Close the drawer when the route changes.
   *
   * The drawer is an overlay, so leaving it open after a navigation covers the
   * page the user just asked for — they would have to dismiss a menu to see what
   * they tapped. The profile menu has always closed on navigation; the drawer did
   * not, because nothing was watching the route for it.
   */
  useEffect(() => setMobileSidebarOpen(false), [location.pathname]);

  /**
   * Behaviour that applies only while the drawer is open: stop the page behind it
   * from scrolling, and let Escape dismiss it.
   *
   * Scrolling the document underneath a fixed overlay moves content the user
   * cannot see and leaves the page in an unexpected position once the menu closes.
   * The previous overflow value is captured and restored, so unmounting with the
   * menu open cannot leave the page permanently unscrollable.
   */
  useEffect(() => {
    if (!mobileSidebarOpen) return undefined;
    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMobileSidebarOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobileSidebarOpen]);

  /**
   * Focus management for the drawer.
   *
   * An overlay that does not move focus into itself is not modal from the
   * keyboard's point of view: the first Tab after opening it goes to the topbar
   * button that opened it, and a keyboard user has to tab through the entire page
   * behind the scrim before reaching the menu they just opened.
   *
   * Three things happen here:
   *
   * 1. Focus moves to the first control in the drawer on open.
   * 2. Tab is trapped inside it, so it cannot escape onto the page behind.
   * 3. Focus returns to the toggle on close — including when closing was caused
   *    by a navigation, where leaving focus on a link that has just been
   *    translated off-screen would strand it on an invisible element.
   *
   * The trap only intervenes at the boundaries, so tab order inside the drawer is
   * untouched. It is the same pattern `DialogShell` uses for the worksheet
   * dialogs, and it is asserted in `DashboardLayout.test.jsx`.
   */
  useEffect(() => {
    if (!mobileSidebarOpen) return undefined;
    const opener = document.activeElement;
    const aside = sidebarRef.current;
    const first = aside ? focusableWithin(aside)[0] : null;
    if (first) first.focus({ preventScroll: true });

    const handleTab = (event) => {
      if (event.key !== 'Tab' || !aside) return;
      const focusable = focusableWithin(aside);
      if (focusable.length === 0) {
        event.preventDefault();
        aside.focus();
        return;
      }
      const firstItem = focusable[0];
      const lastItem = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === firstItem || active === aside || !aside.contains(active)) {
          event.preventDefault();
          lastItem.focus();
        }
      } else if (active === lastItem || active === aside || !aside.contains(active)) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', handleTab);

    return () => {
      document.removeEventListener('keydown', handleTab);
      // The opener may have been removed from the DOM while the drawer was open.
      // Focusing a detached node throws in some browsers and silently does
      // nothing in others, so check first.
      if (opener && opener.isConnected && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    };
  }, [mobileSidebarOpen]);

  /** Keep the toggle's name and state honest when the window crosses the breakpoint. */
  useEffect(() => {
    const query = window.matchMedia('(max-width: 640px)');
    const handleChange = (event) => setIsMobile(event.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  function handleProfileMenuKeyDown(event) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...(profileMenuRef.current?.querySelectorAll('[role="menuitem"]') || [])];
    const currentIndex = items.indexOf(document.activeElement);
    const nextIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  async function handleLogout() {
    setLogoutError('');
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      setLogoutError('Could not sign out. Please try again.');
      setLoggingOut(false);
    }
  }

  function toggleSidebar() {
    if (isMobile) {
      setMobileSidebarOpen((open) => !open);
      return;
    }
    setSidebarCollapsed((collapsed) => {
      const next = !collapsed;
      try { window.localStorage.setItem('vozinsight.sidebarCollapsed', String(next)); }
      catch {}
      return next;
    });
  }

  const avatar = user?.profilePhotoUrl
    ? <img className="avatar avatar-image" src={resolveApiAssetUrl(user.profilePhotoUrl)} alt="" />
    : <span className="avatar" aria-hidden="true">{user?.name?.charAt(0).toUpperCase()}</span>;

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}${mobileSidebarOpen ? ' mobile-sidebar-open' : ''}`}>
      {mobileSidebarOpen && <button className="sidebar-mobile-backdrop" type="button" aria-label="Close sidebar" onClick={() => setMobileSidebarOpen(false)} />}
      <aside
        className="sidebar"
        ref={sidebarRef}
        tabIndex={-1}
        /*
          A closed drawer is translated off-screen but still in the tab order, so
          a keyboard user could tab into navigation they cannot see. `inert`
          removes it from both the tab order and the accessibility tree while it
          is closed, and is only applied on the breakpoint where the drawer
          actually is one — on desktop the sidebar is always visible and must stay
          reachable.
        */
        inert={isMobile && !mobileSidebarOpen}
      >
        <Link className="brand" to="/" aria-label="VOZINSIGHT home">
          <img className="brand-logo" src="/vozinsight-logo.png" alt="VOZINSIGHT" />
        </Link>

        {/*
          No "WORKSPACE" group label. It named a group of one, and a label that
          introduces a single item is decoration rather than structure.
        */}
        <nav className="sidebar-nav" id="app-navigation" aria-label="Main navigation">
          {navigation.map(({ label, to, icon: Icon, end }) => {
            const link = (
              <NavLink
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
                to={to}
                end={end}
                /* Close the drawer on selection. The route-change effect covers
                   navigation, but not re-selecting the page you are already on,
                   which produces no route change and would leave the menu open. */
                onClick={() => setMobileSidebarOpen(false)}
                /* Kept as a touch fallback: the Tooltip below opens on hover and
                   on focus, neither of which a tap reliably produces. */
                title={railCollapsed ? label : undefined}
              >
                <Icon size={18} aria-hidden="true" className="nav-icon" />
                <span className="nav-label">{label}</span>
              </NavLink>
            );
            /*
              In the collapsed rail the label is clipped to a pixel, so the
              `title` attribute was the only thing carrying it — and `title` never
              appears on a touch device and cannot be triggered by a keyboard at
              all. The Tooltip primitive opens on hover *and* on focus and is
              wired with `aria-describedby`, which is the same fix the truncated
              dataset names already use.

              It is only applied when the rail is actually narrow. On a phone the
              label is visible, and a tooltip on top of a visible label is noise.
            */
            return railCollapsed ? (
              <Tooltip key={label} label={label} placement="right">
                {link}
              </Tooltip>
            ) : (
              <Fragment key={label}>{link}</Fragment>
            );
          })}
        </nav>

        {/*
          The static "Personal workspace / Your private space" card is gone. It
          described a workspace concept the product does not have, and it sat
          above the only branding in the rail.
        */}
        <div className="sidebar-bottom">
          <Link className="company-lockup" to="/about" aria-label="About VozLook Studios">
            <img src="/vozlook-studios-logo.png" alt="" />
            <span className="company-lockup-name">VozLook Studios</span>
          </Link>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="sidebar-toggle"
              type="button"
              aria-controls="app-navigation"
              aria-label={isMobile
                ? (mobileSidebarOpen ? 'Close navigation menu' : 'Open navigation menu')
                : (sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar')}
              aria-expanded={isMobile ? mobileSidebarOpen : !sidebarCollapsed}
              onClick={toggleSidebar}
              title={isMobile
                ? (mobileSidebarOpen ? 'Close navigation' : 'Open navigation')
                : (sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar')}
            >
              <span aria-hidden="true">☰</span>
            </button>
            {/*
              The section, not the page heading. Each route renders its own <h1>;
              restating it here would put the same words twice on one screen.
            */}
            <span className="topbar-context">{section}</span>
          </div>
          <div className="topbar-right">
            {/*
              The "Local environment" pill is gone. It was a hardcoded string with
              a green status dot, presented as live connection state, and nothing
              in the application measured it. A status indicator that cannot be
              wrong is not a status indicator.
            */}
            <div className="profile-menu-anchor" ref={profileMenuRef} onKeyDown={handleProfileMenuKeyDown}>
              <button
                ref={profileTriggerRef}
                className="profile-trigger"
                type="button"
                aria-label={`Open profile menu for ${user?.name || 'your account'}`}
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((open) => !open)}
              >
                {avatar}
                <span className="signed-in-name">{user?.name}</span>
                <span className="profile-trigger-chevron" aria-hidden="true">⌄</span>
              </button>
              {profileMenuOpen && (
                <div className="profile-menu" role="menu" aria-label="Profile menu">
                  <div className="profile-menu-identity">
                    {avatar}
                    <span><strong>{user?.name}</strong><small>{user?.email}</small></span>
                  </div>
                  <Link role="menuitem" to="/profile">View Profile</Link>
                  <Link role="menuitem" to="/profile/edit">Edit Profile</Link>
                  {/*
                    About moved to the sidebar navigation. It is product
                    information, not account management, and keeping it in both
                    places would mean the same destination announced twice in two
                    different menus.
                  */}
                  <button role="menuitem" type="button" className="profile-menu-signout" onClick={handleLogout} disabled={loggingOut}>
                    {loggingOut ? 'Signing out…' : 'Sign Out'}
                  </button>
                  {logoutError && <p className="profile-menu-error" role="alert">{logoutError}</p>}
                </div>
              )}
            </div>
          </div>
        </header>
        {logoutError && !profileMenuOpen && <p className="logout-error" role="alert">{logoutError}</p>}
        <main className="page-content"><Outlet /></main>
      </div>
    </div>
  );
}
