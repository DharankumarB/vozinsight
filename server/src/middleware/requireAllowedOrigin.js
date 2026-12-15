import { clientOrigin } from '../config/env.js';

export function requireAllowedOrigin(request, response, next) {
  const origin = request.get('origin');
  if (origin && origin !== clientOrigin) {
    return response.status(403).json({
      success: false,
      message: 'Request origin is not allowed.',
    });
  }
  next();
}
