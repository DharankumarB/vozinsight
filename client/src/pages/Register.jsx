import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import FormField from '../components/ui/FormField.jsx';

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await register({ name: name.trim(), email: email.trim(), password });
      navigate('/', { replace: true, state: { notice: 'Your account is ready. Welcome to VOZINSIGHT.' } });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to create your account. Please try again.');
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-form-wrap">
      <h1>Create your account.</h1>
      <p className="auth-description">Your personal workspace starts here.</p>
      <form className="auth-form" onSubmit={handleSubmit}>
        <FormField
          label="Full name"
          name="name"
          autoComplete="name"
          autoFocus
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
          required
          minLength={2}
          maxLength={80}
        />
        <FormField
          label="Email address"
          name="email"
          autoComplete="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
          required
          maxLength={254}
        />
        <FormField
          label="Password"
          name="password"
          autoComplete="new-password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Create a strong password"
          required
          minLength={8}
          maxLength={128}
          pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,128}"
          title="Use 8–128 characters with an uppercase letter, a lowercase letter, and a number."
          hint="8+ characters with uppercase, lowercase, and a number."
        />
        <FormField
          label="Confirm password"
          name="confirmPassword"
          autoComplete="new-password"
          type="password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          placeholder="Enter your password again"
          required
          maxLength={128}
        />
        {error && <p className="form-message form-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'} <span aria-hidden="true">→</span>
        </button>
      </form>
      <p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
    </div>
  );
}
