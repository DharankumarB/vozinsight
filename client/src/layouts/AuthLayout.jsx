import { Link, Outlet } from 'react-router-dom';

/**
 * The authentication shell: a two-panel split on desktop, a single column on
 * mobile.
 *
 * The left panel carries the product identity — the VozInsight mark, the tagline
 * and the VozLook Studios parent-company line — and an abstract analytics motif.
 * The motif is deliberately *not* a chart of anything: it has no axis values, no
 * series names and no figures, because a decorative panel that looks like real
 * data invites the reader to interpret numbers that do not exist. It is marked
 * `aria-hidden` for the same reason.
 *
 * On mobile the panel is removed entirely rather than shrunk. A phone is short,
 * and the first thing a user needs above the fold is the email field; a
 * decorative panel above it would push the form off screen, which is the exact
 * failure the responsive spec calls out.
 *
 * Note the headline is a `p`, not an `h1`. The page's single `h1` belongs to the
 * form ("Welcome back." / "Create your account."), and a second top-level
 * heading would give assistive technology two competing document titles.
 */
export default function AuthLayout() {
  return (
    <main className="auth-page">
      <div className="auth-shell">
        <aside className="auth-visual" aria-label="About VozInsight">
          <div className="auth-visual-top">
            <Link className="auth-brand" to="/" aria-label="VOZINSIGHT home">
              <img className="brand-logo" src="/vozinsight-logo.png" alt="VOZINSIGHT" />
            </Link>
            <span className="auth-product-name">VOZINSIGHT</span>
          </div>

          <div className="auth-visual-body">
            <p className="auth-visual-headline">Turn Data Into Decisions.</p>
            <p className="auth-visual-copy">
              Profile your data, explore it visually, ask questions in plain
              language, and work in a spreadsheet that understands your numbers.
            </p>

            <div className="auth-motif" aria-hidden="true">
              <svg viewBox="0 0 320 150" role="presentation" focusable="false" aria-hidden="true">
                <defs>
                  <linearGradient id="authMotifFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <g className="auth-motif-grid">
                  {[30, 60, 90, 120].map((y) => (
                    <line key={y} x1="0" y1={y} x2="320" y2={y} />
                  ))}
                </g>
                <path
                  className="auth-motif-area"
                  d="M0 118 L40 104 L80 112 L120 78 L160 88 L200 52 L240 62 L280 30 L320 38 L320 150 L0 150 Z"
                  fill="url(#authMotifFill)"
                />
                <path
                  className="auth-motif-line"
                  d="M0 118 L40 104 L80 112 L120 78 L160 88 L200 52 L240 62 L280 30 L320 38"
                  fill="none"
                />
                <g className="auth-motif-dots">
                  <circle cx="120" cy="78" r="3" />
                  <circle cx="200" cy="52" r="3" />
                  <circle cx="280" cy="30" r="3" />
                </g>
              </svg>
            </div>
          </div>

          <div className="auth-visual-foot">
            <img src="/vozlook-studios-logo.png" alt="" />
            <span>A Product by <strong>VozLook Studios</strong></span>
          </div>
        </aside>

        <section className="auth-panel">
          <div className="auth-card">
            <div className="auth-card-heading">
              <div className="eyebrow"><span className="eyebrow-line" /> VOZINSIGHT</div>
              <div className="auth-tagline">Turn Data Into Decisions.</div>
            </div>
            <Outlet />
          </div>
          <footer className="auth-footer">
            PRIVATE BY DESIGN <span aria-hidden="true">·</span> VOZINSIGHT
            <span aria-hidden="true">·</span>
            <img src="/vozlook-studios-logo.png" alt="" /> A Product by VozLook Studios
          </footer>
        </section>
      </div>
    </main>
  );
}
