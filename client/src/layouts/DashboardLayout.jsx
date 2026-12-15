import { NavLink, Outlet } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const navigation = [
  { label: 'Overview', symbol: '◫', to: '/' },
];

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const [logoutError, setLogoutError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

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

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="VOZINSIGHT home">
          <span className="brand-mark">V</span>
          <span className="brand-word">VOZ<span>INSIGHT</span></span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <NavLink
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              key={item.label}
              to={item.to}
            >
              <span className="nav-symbol" aria-hidden="true">{item.symbol}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="workspace-card">
            <span className="workspace-indicator" />
            <span>
              <strong>Personal workspace</strong>
              <small>Your private space</small>
            </span>
          </div>
          <div className="company-lockup">
            <span>VOZINSIGHT</span>
            <small>Turn Data Into Decisions.</small>
          </div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-divider">/</span> Overview</div>
          <div className="topbar-right">
            <span className="connection-indicator"><i /> Local environment</span>
            <span className="signed-in-name">{user?.name}</span>
            <div className="avatar" aria-label={user?.name}>{user?.name?.charAt(0).toUpperCase()}</div>
            <button className="logout-button" type="button" onClick={handleLogout} disabled={loggingOut}>
              {loggingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </header>
        {logoutError && <p className="logout-error" role="alert">{logoutError}</p>}
        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
