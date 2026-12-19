import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { resolveApiAssetUrl } from '../services/api.js';

const navigation = [
  { label: 'Overview', symbol: '◉', to: '/' },
];

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return window.localStorage.getItem('vozinsight.sidebarCollapsed') === 'true'; }
    catch { return false; }
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const breadcrumbTitle = location.pathname === '/about' ? 'About VOZINSIGHT' : 'Overview';
  const profileMenuRef = useRef(null);
  const profileTriggerRef = useRef(null);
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
    if (window.matchMedia('(max-width: 640px)').matches) {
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

  return (
    <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}${mobileSidebarOpen ? ' mobile-sidebar-open' : ''}`}>
      {mobileSidebarOpen && <button className="sidebar-mobile-backdrop" type="button" aria-label="Close sidebar" onClick={() => setMobileSidebarOpen(false)} />}
      <aside className="sidebar">
        <Link className="brand" to="/" aria-label="VOZINSIGHT home">
          <img className="brand-logo" src="/vozinsight-logo.png" alt="VOZINSIGHT" />
        </Link>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <NavLink
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              key={item.label}
              to={item.to}
              title={sidebarCollapsed ? item.label : undefined}
            >
              <span className="nav-symbol" aria-hidden="true">{item.symbol}</span>
              <span className="nav-label">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="workspace-card">
            <span className="workspace-indicator" />
            <span><strong>Personal workspace</strong><small>Your private space</small></span>
          </div>
          <Link className="company-lockup" to="/about" aria-label="About VozLook Studios">
            <img src="/vozlook-studios-logo.png" alt="" />
            <span>VozLook Studios</span>
            <small>Imagine. Design. Build. Impact.</small>
          </Link>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="sidebar-toggle"
              type="button"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              onClick={toggleSidebar}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <span aria-hidden="true">☰</span>
            </button>
            <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-divider">/</span> {breadcrumbTitle}</div>
          </div>
          <div className="topbar-right">
            <span className="connection-indicator"><i /> Local environment</span>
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
                {user?.profilePhotoUrl
                  ? <img className="avatar avatar-image" src={resolveApiAssetUrl(user.profilePhotoUrl)} alt="" />
                  : <span className="avatar" aria-hidden="true">{user?.name?.charAt(0).toUpperCase()}</span>}
                <span className="signed-in-name">{user?.name}</span>
                <span className="profile-trigger-chevron" aria-hidden="true">⌄</span>
              </button>
              {profileMenuOpen && (
                <div className="profile-menu" role="menu" aria-label="Profile menu">
                  <div className="profile-menu-identity">
                    {user?.profilePhotoUrl
                      ? <img className="avatar avatar-image" src={resolveApiAssetUrl(user.profilePhotoUrl)} alt="" />
                      : <span className="avatar" aria-hidden="true">{user?.name?.charAt(0).toUpperCase()}</span>}
                    <span><strong>{user?.name}</strong><small>{user?.email}</small></span>
                  </div>
                  <Link role="menuitem" to="/profile">View Profile</Link>
                  <Link role="menuitem" to="/profile/edit">Edit Profile</Link>
                  <Link role="menuitem" to="/about">About VOZINSIGHT</Link>
                  <button role="menuitem" type="button" onClick={handleLogout} disabled={loggingOut}>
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
