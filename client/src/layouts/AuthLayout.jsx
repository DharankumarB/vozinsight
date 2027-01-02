import { Link, Outlet } from 'react-router-dom';

/**
 * The four product modules, described in the auth panel.
 *
 * These are the application's real destinations — DataCore, VisualIQ, InsightAI
 * and VozGrid are the routes a user actually lands on — so the panel tells a
 * first-time visitor what the product does before they have signed in. That is
 * the one job a marketing panel on a login page can do honestly.
 *
 * What it deliberately does not contain: figures, "trusted by" counts, sample
 * charts or testimonials. A decorative panel that looks like real data invites
 * the reader to interpret numbers that do not exist, and a first impression built
 * on invented metrics is the opposite of premium.
 */
const CAPABILITIES = [
  { id: 'datacore', name: 'DataCore', detail: 'Profile and understand your data' },
  { id: 'visualiq', name: 'VisualIQ', detail: 'Charts and visual exploration' },
  { id: 'insightai', name: 'InsightAI', detail: 'Ask questions in plain language' },
  { id: 'vozgrid', name: 'VozGrid', detail: 'A spreadsheet that knows your numbers' },
];

/** A distinct geometric mark per module. Inline, so there is nothing to load. */
function CapabilityMark({ id }) {
  const common = { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' };
  switch (id) {
    case 'datacore':
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="5" height="5" rx="1" />
          <rect x="9.5" y="1.5" width="5" height="5" rx="1" />
          <rect x="1.5" y="9.5" width="5" height="5" rx="1" />
          <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
        </svg>
      );
    case 'visualiq':
      return (
        <svg {...common}>
          <rect x="1.5" y="9" width="3" height="5.5" rx="1" />
          <rect x="6.5" y="5" width="3" height="9.5" rx="1" />
          <rect x="11.5" y="1.5" width="3" height="13" rx="1" />
        </svg>
      );
    case 'insightai':
      return (
        <svg {...common}>
          <path d="M8 1.5 L9.6 6.4 L14.5 8 L9.6 9.6 L8 14.5 L6.4 9.6 L1.5 8 L6.4 6.4 Z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" strokeWidth="1.4" />
          <line x1="1.5" y1="6.5" x2="14.5" y2="6.5" strokeWidth="1.4" />
          <line x1="6" y1="6.5" x2="6" y2="13.5" strokeWidth="1.4" />
        </svg>
      );
  }
}

/**
 * The authentication shell: a two-panel split on desktop, a single column on
 * mobile.
 *
 * The left panel carries the product identity — the VozInsight mark, the tagline
 * and the VozLook Studios parent-company line — plus an abstract analytics motif
 * and the four product modules.
 *
 * The motif is deliberately *not* a chart of anything: it has no axis values, no
 * series names and no figures, because a decorative panel that looks like real
 * data invites the reader to interpret numbers that do not exist. It is marked
 * `aria-hidden` for the same reason.
 *
 * It does draw itself in on load. That is the one piece of motion on the page,
 * and it earns its place: it reads as "the product is working" at exactly the
 * moment a visitor is deciding whether to trust it. Everything about it is
 * suppressed under `prefers-reduced-motion`, where the finished line is simply
 * shown.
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
                {/*
                  `pathLength="1"` normalises the path to a unit length, so the
                  draw-on animation is `dashoffset: 1 -> 0` regardless of how the
                  geometry is later edited. Without it the dash values would have
                  to be recomputed by hand every time a point moved.
                */}
                <path
                  className="auth-motif-line"
                  pathLength="1"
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

            <ul className="auth-capabilities">
              {CAPABILITIES.map((capability) => (
                <li key={capability.id} className="auth-capability">
                  <span className="auth-capability-mark">
                    <CapabilityMark id={capability.id} />
                  </span>
                  <span className="auth-capability-text">
                    <strong>{capability.name}</strong>
                    <small>{capability.detail}</small>
                  </span>
                </li>
              ))}
            </ul>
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
