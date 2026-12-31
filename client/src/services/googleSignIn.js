/**
 * Loading Google Identity Services and exchanging its credential.
 *
 * This module owns the only two things that need care on the client:
 *
 * 1. The Google script is a third-party script. It is loaded on demand, only when
 *    a client id is configured, and only once. Nothing about the application's
 *    own behaviour depends on it — if it fails to load, password sign-in still
 *    works and the button simply does not appear.
 *
 * 2. The credential Google hands back is an ID token. It is posted to
 *    `/auth/google`, where it is verified, and then it is gone. It is never stored
 *    in localStorage, never kept in component state beyond the request, and never
 *    used as a session: the session is the cookie VozInsight issues in response.
 *
 * The client id is public by design — it identifies the application to Google and
 * is embedded in every page that uses Sign In With Google. It is not a secret and
 * does not belong in `.env` on the server; it is a build-time constant here.
 */

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/** The configured client id, or '' when Google sign-in has not been set up. */
export function getGoogleClientId() {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';
}

/** True when Google sign-in is configured and the button may be rendered. */
export function isGoogleSignInEnabled() {
  return getGoogleClientId().length > 0;
}

let scriptPromise;

/**
 * Loads the Google script once and resolves when `window.google` is usable.
 *
 * Cached so a second call returns the same promise rather than inserting the
 * script twice — the library is a singleton and a second load would replace the
 * first, leaving an earlier `initialize` callback detached.
 */
function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${SCRIPT_URL}"]`);
    const script = existing || document.createElement('script');
    if (!existing) {
      script.src = SCRIPT_URL;
      script.async = true;
      script.defer = true;
    }
    script.addEventListener('load', () => {
      if (window.google?.accounts?.id) resolve(window.google);
      else reject(new Error('The Google sign-in script loaded but did not initialise.'));
    });
    script.addEventListener('error', () => reject(new Error('The Google sign-in script could not be loaded.')));
    if (!existing) document.head.appendChild(script);
  });

  // A failed load should not poison the cache: the user may retry, or the network
  // may recover, and the next call must be able to try again.
  scriptPromise.catch(() => { scriptPromise = undefined; });
  return scriptPromise;
}

/**
 * Renders the Google button into `element` and calls `onCredential` with the
 * token whenever the user completes a sign-in.
 *
 * `onCredential` is the only channel the credential leaves through, and it is
 * handed straight to the API call that verifies it. Nothing is persisted.
 *
 * @param {HTMLElement} element the container to render into
 * @param {(idToken: string) => Promise<void>} onCredential receives the ID token
 * @returns {Promise<() => void>} a cleanup function that disables auto-select
 */
export async function renderGoogleButton(element, onCredential) {
  const clientId = getGoogleClientId();
  if (!clientId) throw new Error('Google sign-in is not configured.');

  const google = await loadGoogleScript();

  google.accounts.id.initialize({
    client_id: clientId,
    callback: (response) => {
      // `response.credential` is a JWT. It is passed up and immediately
      // discarded by the caller once the session is issued.
      if (response?.credential) onCredential(response.credential).catch(() => {});
    },
    // Deliberately not enabling auto-select: silently signing a returning user in
    // on page load is exactly the surprise this application should not produce.
    auto_select: false,
    cancel_on_tap_outside: true,
  });

  google.accounts.id.renderButton(element, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    logo_alignment: 'left',
    width: 320,
    locale: 'en',
  });

  return () => {
    try { google.accounts.id.cancel(); } catch { /* already gone */ }
  };
}
