import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { getServerConfigurationErrors, validateServerConfiguration } from '../src/config/env.js';

const originalJwtSecret = process.env.JWT_SECRET;
const originalMongoUri = process.env.MONGODB_URI;

afterEach(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;

  if (originalMongoUri === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = originalMongoUri;
});

test('requires a JWT secret with at least 32 non-whitespace characters', () => {
  process.env.JWT_SECRET = 'short';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/vozinsight';
  assert.deepEqual(getServerConfigurationErrors(), ['JWT_SECRET (at least 32 characters)']);

  delete process.env.JWT_SECRET;
  assert.deepEqual(getServerConfigurationErrors(), ['JWT_SECRET (at least 32 characters)']);
});

test('requires a MongoDB URI and reports only missing variable names', () => {
  const secret = 'temporary-test-secret-that-must-not-be-logged';
  process.env.JWT_SECRET = secret;
  delete process.env.MONGODB_URI;

  assert.throws(validateServerConfiguration, (error) => {
    assert.equal(error.code, 'SERVER_CONFIGURATION_INVALID');
    assert.match(error.message, /MONGODB_URI/);
    assert.doesNotMatch(error.message, new RegExp(secret));
    return true;
  });
});

test('accepts a configured database URI and sufficiently long secret', () => {
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/vozinsight';

  assert.deepEqual(getServerConfigurationErrors(), []);
  assert.doesNotThrow(validateServerConfiguration);
});
