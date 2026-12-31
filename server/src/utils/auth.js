import jwt from 'jsonwebtoken';

export const AUTH_COOKIE_NAME = 'vozinsight_token';
export const AUTH_COOKIE_PATH = '/api';
export const LEGACY_AUTH_COOKIE_PATH = '/api/auth';
export const AUTH_TOKEN_MAX_AGE = 24 * 60 * 60 * 1000;

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 32) {
    const error = new Error(
      'Authentication is not configured. Set JWT_SECRET to a random secret of at least 32 characters in the project-root .env file or server environment.',
    );
    error.statusCode = 503;
    throw error;
  }
  return secret;
}

export function createAuthToken(userId) {
  return jwt.sign({}, getJwtSecret(), {
    algorithm: 'HS256',
    subject: userId.toString(),
    expiresIn: '1d',
  });
}

export function getAuthCookieOptions(path = AUTH_COOKIE_PATH) {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path,
    maxAge: AUTH_TOKEN_MAX_AGE,
  };
}

export function getAuthCookieClearOptions(path = AUTH_COOKIE_PATH) {
  const { maxAge: _maxAge, ...options } = getAuthCookieOptions(path);
  return options;
}

export function toSafeUser(user) {
  const updatedAt = user.updatedAt instanceof Date ? user.updatedAt.getTime() : '';
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    profilePhotoUrl: user.profilePhotoId
      ? `/api/users/me/photo?v=${updatedAt}`
      : null,
    // Which sign-in methods this account actually has, read from the stored list
    // rather than inferred from `googleId` presence so the two cannot disagree.
    // The profile page uses this to offer Google sign-in only for an account that
    // genuinely has it, and a password form only for one that genuinely has a
    // password. The hash itself is never included: `hasPassword` is a boolean.
    authProviders: (user.authProviders || []).filter(Boolean),
    hasPassword: Boolean(user.passwordHash),
  };
}
