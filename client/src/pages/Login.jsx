import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import GoogleSignInButton from '../components/GoogleSignInButton.jsx';
import { isGoogleSignInEnabled } from '../services/googleSignIn.js';

export default function Login() {
  const { login, loginWithGoogle } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /**
   * Signs in with a credential Google has already verified in the browser.
   *
   * The token is posted once and discarded; the session that results is the same
   * cookie a password login sets, so nothing downstream changes.
   */
  async function handleGoogleCredential(idToken) {
    setError('');
    setSubmitting(true);
    try {
      await loginWithGoogle(idToken);
      const destination = location.state?.from?.pathname || '/';
      navigate(destination, { replace: true, state: { notice: 'Welcome back.' } });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to sign in with Google. Please try again.');
      setSubmitting(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      const destination = location.state?.from?.pathname || '/';
      navigate(destination, { replace: true, state: { notice: 'Welcome back.' } });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to sign in. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-form-wrap">
      <h1>Welcome back.</h1>
      <p className="auth-description">Sign in to your personal workspace.</p>
      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="form-field">
          <span>Email address</span>
          <input
            autoComplete="email"
            autoFocus
            type="email"
            name="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            required
            maxLength={254}
          />
        </label>
        <label className="form-field">
          <span>Password</span>
          <input
            autoComplete="current-password"
            type="password"
            name="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Enter your password"
            required
            maxLength={128}
          />
        </label>
        {error && <p className="form-message form-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'} <span aria-hidden="true">→</span>
        </button>
      </form>
      {isGoogleSignInEnabled() && (
        <>
          <div className="auth-divider" role="presentation">
            <span>or</span>
          </div>
          <GoogleSignInButton
            onCredential={handleGoogleCredential}
            disabled={submitting}
          />
        </>
      )}
      <p className="auth-switch">New to VOZINSIGHT? <Link to="/register">Create an account</Link></p>
    </div>
  );
}
