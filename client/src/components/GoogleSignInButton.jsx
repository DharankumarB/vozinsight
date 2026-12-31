import { useEffect, useRef, useState } from 'react';
import { getGoogleClientId, renderGoogleButton } from '../services/googleSignIn.js';

/**
 * The "Continue with Google" control.
 *
 * Rendered only when a client id is configured, so a deployment without Google
 * sign-in shows exactly the password form it always did — no dead button, no
 * third-party script loaded for a feature that is switched off.
 *
 * The button itself is drawn by Google's script, which keeps the real Google
 * branding and its own accessibility semantics. What this component adds is the
 * container, a loading state, and an error message for the case where the script
 * cannot be reached.
 */
export default function GoogleSignInButton({ onCredential, disabled = false }) {
  const containerRef = useRef(null);
  const [loadState, setLoadState] = useState('loading');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const element = containerRef.current;
    if (!element || !getGoogleClientId()) return undefined;

    let cancelled = false;
    let cleanup;

    renderGoogleButton(element, onCredential)
      .then((dispose) => {
        if (cancelled) { dispose?.(); return; }
        cleanup = dispose;
        setLoadState('ready');
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadState('failed');
        setLoadError(error.message);
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [onCredential]);

  // Nothing configured: render nothing rather than a broken control.
  if (!getGoogleClientId()) return null;

  return (
    <div className="google-signin">
      {loadState === 'loading' && (
        <p className="google-signin-note" role="status">Loading Google sign-in…</p>
      )}
      {loadState === 'failed' && (
        <p className="form-message form-error" role="alert">
          Google sign-in is unavailable right now. You can still sign in with your password.
          {loadError ? ` (${loadError})` : ''}
        </p>
      )}
      <div
        ref={containerRef}
        className="google-signin-button"
        data-disabled={disabled ? 'true' : 'false'}
        // While a request is in flight the button is hidden behind an overlay
        // rather than removed, so the container Google rendered into stays valid.
        style={disabled ? { opacity: 0.6, pointerEvents: 'none' } : undefined}
      />
    </div>
  );
}
