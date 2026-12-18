import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import UserAvatar from '../components/UserAvatar.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const ACCEPTED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export default function EditUserProfile() {
  const { user, refreshUser, updateProfile } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState(user?.name || '');
  const [photo, setPhoto] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [removePhoto, setRemovePhoto] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    refreshUser().catch((requestError) => {
      if (active) setError(requestError.response?.data?.message || 'Could not load your account information.');
    });
    return () => { active = false; };
  }, [refreshUser]);

  useEffect(() => {
    if (!photo) { setPreviewUrl(''); return undefined; }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function handlePhotoChange(event) {
    const selected = event.target.files?.[0] || null;
    setError('');
    if (!selected) { setPhoto(null); return; }
    if (!ACCEPTED_PHOTO_TYPES.includes(selected.type)) {
      setPhoto(null);
      event.target.value = '';
      setError('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (selected.size > MAX_PHOTO_BYTES) {
      setPhoto(null);
      event.target.value = '';
      setError('Profile photos must be 2 MB or smaller.');
      return;
    }
    setRemovePhoto(false);
    setPhoto(selected);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      setError('Your name must be between 2 and 80 characters.');
      return;
    }
    setSaving(true);
    try {
      const formData = new FormData();
      formData.set('name', cleanName);
      if (photo) formData.set('photo', photo);
      if (removePhoto) formData.set('removePhoto', 'true');
      await updateProfile(formData);
      navigate('/profile', { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save your profile. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const previewUser = {
    ...user,
    name,
    profilePhotoUrl: removePhoto ? null : previewUrl || user?.profilePhotoUrl,
  };

  return (
    <section className="user-profile-page">
      <div className="user-profile-heading">
        <div><div className="eyebrow">ACCOUNT</div><h1>Edit profile</h1><p>Update your name and profile photo.</p></div>
        <Link className="secondary-button" to="/profile">Cancel</Link>
      </div>
      <form className="user-profile-card user-profile-form" onSubmit={handleSubmit} noValidate>
        <div className="user-profile-photo-editor">
          <UserAvatar user={previewUser} className="user-profile-photo" />
          <label className="secondary-button user-photo-select" htmlFor="profile-photo">Choose photo</label>
          <input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} aria-describedby="profile-photo-help" />
          <small id="profile-photo-help">JPG, PNG, or WebP. Maximum 2 MB.</small>
          {user?.profilePhotoUrl && !removePhoto && !photo && (
            <button className="text-button" type="button" onClick={() => setRemovePhoto(true)}>Remove current photo</button>
          )}
          {removePhoto && <button className="text-button" type="button" onClick={() => setRemovePhoto(false)}>Keep current photo</button>}
        </div>
        <label className="user-profile-field" htmlFor="profile-name">Full name
          <input id="profile-name" name="name" type="text" autoComplete="name" minLength={2} maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="user-profile-field" htmlFor="profile-email">Email address
          <input id="profile-email" type="email" value={user?.email || ''} readOnly aria-describedby="profile-email-help" />
          <small id="profile-email-help">Login email changes require a separate verification flow.</small>
        </label>
        {error && <p className="user-profile-error" role="alert">{error}</p>}
        <div className="user-profile-form-actions">
          <Link className="secondary-button" to="/profile">Cancel</Link>
          <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </section>
  );
}
