import { resolveApiAssetUrl } from '../services/api.js';

export default function UserAvatar({ user, className = '' }) {
  const classes = `user-avatar ${className}`.trim();
  return user?.profilePhotoUrl
    ? <img className={`${classes} user-avatar-image`} src={resolveApiAssetUrl(user.profilePhotoUrl)} alt="" />
    : <span className={classes} aria-hidden="true">{user?.name?.trim()?.charAt(0)?.toUpperCase() || '?'}</span>;
}
