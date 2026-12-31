import User from '../models/User.js';
import { googleAuthUser, loginUser, registerUser } from '../services/auth.service.js';
import {
  AUTH_COOKIE_NAME,
  LEGACY_AUTH_COOKIE_PATH,
  getAuthCookieClearOptions,
  getAuthCookieOptions,
  toSafeUser,
} from '../utils/auth.js';
import { googleAuthSchema, loginSchema, registerSchema } from '../validators/auth.validators.js';

function setAuthCookie(response, token) {
  response.clearCookie(AUTH_COOKIE_NAME, getAuthCookieClearOptions(LEGACY_AUTH_COOKIE_PATH));
  response.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());
}

function clearAuthCookies(response) {
  response.clearCookie(AUTH_COOKIE_NAME, getAuthCookieClearOptions());
  response.clearCookie(AUTH_COOKIE_NAME, getAuthCookieClearOptions(LEGACY_AUTH_COOKIE_PATH));
}

function parseBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const error = new Error('Please check the provided information.');
    error.statusCode = 400;
    error.details = result.error.flatten().fieldErrors;
    throw error;
  }
  return result.data;
}

export async function register(request, response) {
  const input = parseBody(registerSchema, request.body);
  const { user, token } = await registerUser(input);
  setAuthCookie(response, token);
  response.status(201).json({ success: true, user: toSafeUser(user) });
}

export async function login(request, response) {
  const input = parseBody(loginSchema, request.body);
  const { user, token } = await loginUser(input);
  setAuthCookie(response, token);
  response.json({ success: true, user: toSafeUser(user) });
}

/**
 * Exchanges a Google ID token for a VozInsight session.
 *
 * The session issued here is the same kind a password login issues, and it is set
 * with the same cookie helper, so everything downstream — auth middleware, the
 * /me endpoint, logout, the client's session check — behaves identically
 * whichever method was used. Google's token is verified and then discarded; it is
 * never stored and never becomes the session.
 */
export async function googleLogin(request, response) {
  const input = parseBody(googleAuthSchema, request.body);
  const { user, token } = await googleAuthUser(input);
  setAuthCookie(response, token);
  response.json({ success: true, user: toSafeUser(user) });
}

export async function currentUser(request, response) {
  // `passwordHash` is `select: false` on the schema, so it is omitted unless
  // explicitly requested. `toSafeUser` derives `hasPassword` from it, and without
  // this the client is told a password account has no password — which would hide
  // the password form from exactly the users who need it.
  const user = await User.findById(request.authUserId).select('+passwordHash');
  if (!user) {
    const error = new Error('Authentication required.');
    error.statusCode = 401;
    throw error;
  }
  setAuthCookie(response, request.cookies[AUTH_COOKIE_NAME]);
  response.json({ success: true, user: toSafeUser(user) });
}

export function logout(_request, response) {
  clearAuthCookies(response);
  response.json({ success: true, message: 'Logged out successfully.' });
}
