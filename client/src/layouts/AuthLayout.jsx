import { Link, Outlet } from 'react-router-dom';

export default function AuthLayout() {
  return (
    <main className="auth-page">
      <Link className="brand auth-brand" to="/" aria-label="VOZINSIGHT">
        <img className="brand-logo" src="/vozinsight-logo.png" alt="VOZINSIGHT" />
      </Link>
      <section className="auth-card">
        <div className="auth-card-heading">
          <div className="eyebrow"><span className="eyebrow-line" /> VOZINSIGHT</div>
          <div className="auth-tagline">Turn Data Into Decisions.</div>
        </div>
        <Outlet />
      </section>
      <footer className="auth-footer">PRIVATE BY DESIGN <span>·</span> VOZINSIGHT <span>·</span> <img src="/vozlook-studios-logo.png" alt="" /> A Product by VozLook Studios</footer>
    </main>
  );
}
