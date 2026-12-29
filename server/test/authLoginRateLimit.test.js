/**
 * The login rate limit is configurable, and its production default is not.
 *
 * Ten attempts per fifteen minutes per IP is what makes brute-forcing a password
 * impractical, so the default is asserted here rather than left to drift. The
 * browser acceptance suite logs in once per test and needs a higher ceiling, so
 * the ceiling is read from the environment — and a malformed value must fall
 * back to the default instead of producing `NaN`, which would make
 * `express-rate-limit` refuse every request.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_LOGIN_LIMIT,
  DEFAULT_LOGIN_WINDOW_MS,
  readPositiveInteger,
  loginRateLimit,
  loginRateWindowMs,
} from '../src/routes/auth.routes.js';

test('the production defaults are ten attempts per fifteen minutes', () => {
  assert.equal(DEFAULT_LOGIN_LIMIT, 10);
  assert.equal(DEFAULT_LOGIN_WINDOW_MS, 15 * 60 * 1000);
});

test('an unset variable keeps the default', () => {
  const previous = process.env.AUTH_LOGIN_RATE_LIMIT;
  delete process.env.AUTH_LOGIN_RATE_LIMIT;
  try {
    assert.equal(readPositiveInteger('AUTH_LOGIN_RATE_LIMIT', 10), 10);
  } finally {
    if (previous === undefined) delete process.env.AUTH_LOGIN_RATE_LIMIT;
    else process.env.AUTH_LOGIN_RATE_LIMIT = previous;
  }
});

test('a whole positive number is used as given', () => {
  assert.equal(readPositiveInteger('Voz_TEST_WHOLE', 10), 10); // unset
  process.env.Voz_TEST_WHOLE = '250';
  try {
    assert.equal(readPositiveInteger('Voz_TEST_WHOLE', 10), 250);
  } finally {
    delete process.env.Voz_TEST_WHOLE;
  }
});

test('a malformed value falls back rather than producing NaN', () => {
  // `1e3` is deliberately absent: it is a whole positive number (1000) and is
  // used as given. What must never happen is a value that is not a usable limit.
  const cases = ['', '   ', '0', '-1', '1.5', 'abc', 'Infinity', 'null'];
  for (const value of cases) {
    process.env.Voz_TEST_BAD = value;
    try {
      const result = readPositiveInteger('Voz_TEST_BAD', 10);
      assert.ok(Number.isInteger(result) && result > 0, `${JSON.stringify(value)} must give a usable limit, got ${result}`);
    } finally {
      delete process.env.Voz_TEST_BAD;
    }
  }
});

test('the exported limit is a usable whole number', () => {
  assert.ok(Number.isInteger(loginRateLimit) && loginRateLimit > 0);
  assert.ok(Number.isInteger(loginRateWindowMs) && loginRateWindowMs > 0);
});
