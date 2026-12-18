import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';

function formatCreatedAt(value) {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleDateString(undefined, {
    year: 'numeric', month: 'long', day: 'numeric',
  });
}

export default function UserProfile() {
  const { user, syncUser } = useAuth();
  const [profile, setProfile] = useState(user);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/users/me')
      .then(({ data }) => {
        if (!active) return;
        setProfile(data.user);
        syncUser(data.user);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load your profile.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [syncUser]);

  if (loading) return <div className="user-profile-feedback" role="status">Loading your profile…</div>;
  if (error && !profile) return <div className="user-profile-feedback user-profile-error" role="alert">{error}</div>;

  return (
    <section className="user-profile-page">
      <div className="user-profile-heading">
        <div><div className="eyebrow">ACCOUNT</div><h1>Your profile</h1><p>Manage your personal information and photo.</p></div>
        <Link className="primary-button user-profile-edit-link" to="/profile/edit">Edit Profile</Link>
      </div>
      {error && <p className="user-profile-error" role="alert">{error}</p>}
      <article className="user-profile-card">
        <div className="user-profile-summary">
          <UserAvatar user={profile} className="user-profile-photo" />
          <div><h2>{profile?.name}</h2><p>{profile?.email}</p></div>
        </div>
        <dl className="user-profile-details">
          <div><dt>Full name</dt><dd>{profile?.name}</dd></div>
          <div><dt>Email address</dt><dd>{profile?.email}</dd></div>
          <div><dt>Account created</dt><dd>{formatCreatedAt(profile?.createdAt)}</dd></div>
          <div><dt>Workspace</dt><dd>Personal workspace</dd></div>
        </dl>
      </article>
    </section>
  );
}
