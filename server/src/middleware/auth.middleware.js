import jwt from 'jsonwebtoken';
import { AUTH_COOKIE_NAME, getJwtSecret } from '../utils/auth.js';

export function requireAuth(request, _response, next) {
  const token = request.cookies?.[AUTH_COOKIE_NAME];
  if (!token) {
    return next(authenticationError());
  }

  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      return next(authenticationError());
    }
    request.authUserId = payload.sub;
    return next();
  } catch (error) {
    if (error.statusCode === 503) return next(error);
    return next(authenticationError());
  }
}

function authenticationError() {
  const error = new Error('Authentication required.');
  error.statusCode = 401;
  return error;
}
