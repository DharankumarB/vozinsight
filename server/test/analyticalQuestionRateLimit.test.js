/**
 * The analytical-question rate limit is configurable, and its production default
 * is not.
 *
 * Thirty questions per fifteen minutes per IP is what keeps an expensive
 * server-side analysis endpoint from being hammered, so the default is asserted
 * here rather than left to drift. The browser acceptance suite needs a higher
 * ceiling — the report page issues an `/ask` call on load, and 66 tests against
 * one API from one IP exhaust the budget before the suite finishes — so the
 * ceiling is read from the environment, and a malformed value must fall back to
 * the default instead of producing `NaN`, which would make `express-rate-limit`
 * refuse every request.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_QUESTION_LIMIT } from '../src/routes/dataset.routes.js';
import { readPositiveInteger } from '../src/routes/auth.routes.js';

test('the production default is thirty analytical questions per fifteen minutes', () => {
  assert.equal(DEFAULT_QUESTION_LIMIT, 30);
});

test('an unset variable keeps the default', () => {
  const previous = process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
  delete process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
  try {
    assert.equal(readPositiveInteger('ANALYTICAL_QUESTION_RATE_LIMIT', DEFAULT_QUESTION_LIMIT), 30);
  } finally {
    if (previous === undefined) delete process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
    else process.env.ANALYTICAL_QUESTION_RATE_LIMIT = previous;
  }
});

test('a malformed value falls back rather than disabling the limiter', () => {
  const previous = process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
  try {
    for (const bad of ['', '0', '-5', '1.5', 'many', 'NaN']) {
      process.env.ANALYTICAL_QUESTION_RATE_LIMIT = bad;
      assert.equal(
        readPositiveInteger('ANALYTICAL_QUESTION_RATE_LIMIT', DEFAULT_QUESTION_LIMIT),
        30,
        `${JSON.stringify(bad)} must not produce an unbounded or broken limiter`,
      );
    }
  } finally {
    if (previous === undefined) delete process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
    else process.env.ANALYTICAL_QUESTION_RATE_LIMIT = previous;
  }
});

test('a whole positive number is used as given', () => {
  const previous = process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
  try {
    process.env.ANALYTICAL_QUESTION_RATE_LIMIT = '500';
    assert.equal(readPositiveInteger('ANALYTICAL_QUESTION_RATE_LIMIT', DEFAULT_QUESTION_LIMIT), 500);
  } finally {
    if (previous === undefined) delete process.env.ANALYTICAL_QUESTION_RATE_LIMIT;
    else process.env.ANALYTICAL_QUESTION_RATE_LIMIT = previous;
  }
});
