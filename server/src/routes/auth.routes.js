import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { currentUser, googleLogin, login, logout, register } from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';

const router = Router();

/**
 * The production defaults. They are deliberately not weakened by this module,
 * and they are exported so a test can fail if either one ever drifts.
 */
export const DEFAULT_LOGIN_LIMIT = 10;
export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000;

/**
 * Reads a whole, positive number from the environment, or a default.
 *
 * A malformed value falls back to the default rather than to `NaN`, which would
 * make `express-rate-limit` refuse every request — a typo in a variable would
 * otherwise take login down for everyone.
 */
export function readPositiveInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) return fallback;
  return parsed;
}

/**
 * How many logins one client IP may attempt in the window.
 *
 * Production keeps the default of 10, which is what makes brute-forcing a
 * password impractical. The browser acceptance suite logs in once per test, so
 * it needs a higher ceiling than production — `AUTH_LOGIN_RATE_LIMIT` raises it
 * for that job only. Leaving the variable unset anywhere else changes nothing.
 */
export const loginRateLimit = readPositiveInteger('AUTH_LOGIN_RATE_LIMIT', DEFAULT_LOGIN_LIMIT);
export const loginRateWindowMs = readPositiveInteger('AUTH_LOGIN_RATE_WINDOW_MS', DEFAULT_LOGIN_WINDOW_MS);

export const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many registration attempts. Please try again later.',
    });
  },
});

// Login is limited separately from registration: this is the endpoint that accepts
// a password, so it is the one worth hammering. Ten requests per fifteen minutes.
//
// Exported so a test can reset it between cases. This limit stands in for account
// lockout: without a reset, one test that exhausts the budget makes every later
// test in the same process fail on a 429 rather than on what it meant to check.
export const loginLimiter = rateLimit({
  windowMs: loginRateWindowMs,
  limit: loginRateLimit,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      success: false,
      message: 'Too many login attempts. Please try again later.',
    });
  },
});

router.post('/register', registerLimiter, register);
router.post('/login', loginLimiter, login);

// Exchanging a Google credential for a VozInsight session.
//
// Rate limited with the login limiter rather than its own: it is the same kind of
// endpoint — one that grants a session — and it accepts a token an attacker can
// submit repeatedly. Google does the verification; this limit is about the
// endpoint itself not being usable as a hammer. The body is validated by
// `googleAuthSchema` in the controller, the same way /login and /register are
// validated, so a malformed or missing token is rejected before any request is
// made to Google.
router.post('/google', loginLimiter, googleLogin);

router.get('/me', requireAuth, currentUser);
router.post('/logout', requireAuth, logout);

export default router;
