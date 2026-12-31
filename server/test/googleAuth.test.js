import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { describeMongo, startMongo, stopMongo } from './helpers/mongoTestServer.js';
import app from '../src/app.js';
import User from '../src/models/User.js';
import { loginLimiter } from '../src/routes/auth.routes.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-123456';

/**
 * Google sign-in.
 *
 * What is *not* tested here: `google-auth-library`'s verification. It fetches
 * Google's rotating signing keys over the network, so a test of it is a test of
 * Google's availability, and it is not ours to verify — the library is the
 * authority on whether a token is genuine.
 *
 * What is tested is the part that is ours and actually risky: the policy that
 * decides which VozInsight account a *verified* identity may open. Getting the
 * signature check right is worthless if the linking rules afterwards let an
 * unverified address take over someone else's account.
 *
 * So the claim sets below are modelled on a real verified payload — `sub`,
 * `email`, `email_verified`, `name` — and the policy is driven directly with
 * them. The HTTP route is tested separately for the parts that do not need a
 * cryptographic answer: input validation and the rate limit.
 */
const verified = { sub: 'google-sub-1', email: 'linked@example.com', emailVerified: true, name: 'Linked User' };
const unverified = { ...verified, emailVerified: false };
const otherIdentity = { ...verified, sub: 'google-sub-2' };

// A real bcrypt hash of a throwaway password, so a test can prove the hash
// survived linking without depending on bcrypt's cost in the assertion itself.
const EXISTING_PASSWORD_HASH = '$2b$12$I2dofNLXLCKQUaPKT3wlI.6m9SzluDJHHl7tZTOY6xq.BAHKBH95q';

let mongo;

before(async () => {
  mongo = await startMongo();
  await mongoose.connect(mongo.uri);
  console.log(`googleAuth.test.js using ${describeMongo(mongo)}`);
});

beforeEach(async () => {
  await loginLimiter.resetKey('127.0.0.1');
  await User.deleteMany({});
});

after(async () => {
  await stopMongo();
  await mongoose.disconnect();
});

test('a Google account is created with no password and the google method', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  const { user, created } = await findOrCreateUserFromGoogle(verified);

  assert.equal(created, true);
  const stored = await User.findById(user._id).select('+passwordHash +authProviders');
  // No password means password login can never succeed for this account.
  assert.equal(stored.passwordHash, undefined);
  assert.deepEqual(stored.authProviders, ['google']);
  assert.equal(stored.googleId, 'google-sub-1');
});

test('an existing password account gains Google and keeps its password', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  const existing = await User.create({
    name: 'Linked User',
    email: verified.email,
    passwordHash: EXISTING_PASSWORD_HASH,
    authProviders: ['password'],
  });

  const { user, created } = await findOrCreateUserFromGoogle(verified);

  assert.equal(created, false);
  assert.equal(user._id.toString(), existing._id.toString());

  const stored = await User.findById(user._id).select('+passwordHash +authProviders');
  // Both methods now work. The password was neither cleared nor replaced.
  assert.equal(stored.passwordHash, EXISTING_PASSWORD_HASH);
  assert.deepEqual(new Set(stored.authProviders), new Set(['password', 'google']));
  assert.equal(stored.googleId, 'google-sub-1');
});

test('an unverified Google email cannot take over an existing password account', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  await User.create({
    name: 'Linked User',
    email: verified.email,
    passwordHash: EXISTING_PASSWORD_HASH,
    authProviders: ['password'],
  });

  await assert.rejects(
    () => findOrCreateUserFromGoogle(unverified),
    (error) => error.statusCode === 403,
    'linking an unverified address must be refused',
  );

  // The account is untouched and no second account was created for the claim.
  const stored = await User.findOne({ email: verified.email }).select('+googleId');
  assert.equal(stored.googleId, undefined);
  assert.deepEqual(stored.authProviders, ['password']);
  assert.equal(await User.countDocuments({}), 1);
});

test('two Google identities cannot both own one email address', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  await User.create({ name: 'First', email: verified.email, passwordHash: EXISTING_PASSWORD_HASH, googleId: 'google-sub-1' });

  await assert.rejects(
    () => findOrCreateUserFromGoogle(otherIdentity),
    (error) => error.statusCode === 409,
  );

  const stored = await User.findOne({ email: verified.email });
  // The first identity keeps the account.
  assert.equal(stored.googleId, 'google-sub-1');
});

test('an already-linked identity signs in to its own account rather than duplicating', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  const first = await findOrCreateUserFromGoogle(verified);
  const second = await findOrCreateUserFromGoogle(verified);

  assert.equal(second.created, false);
  assert.equal(second.user._id.toString(), first.user._id.toString());
  assert.equal(await User.countDocuments({}), 1);
});

test('the /google route rejects a missing token with a 400 and no session', async () => {
  const response = await request(app).post('/api/auth/google').send({});

  assert.equal(response.status, 400);
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(await User.countDocuments({}), 0);
});

test('the /google route spends the login rate-limit budget', async () => {
  // A missing token is the cheapest thing to send, and it must not be free:
  // without this the endpoint could be hammered without limit.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await request(app).post('/api/auth/google').send({});
    assert.equal(response.status, 400, `attempt ${attempt + 1} should reach validation`);
  }

  const limited = await request(app).post('/api/auth/google').send({});
  assert.equal(limited.status, 429);
});

test('the profile payload reports which methods an account has, never a hash', async () => {
  const { toSafeUser } = await import('../src/utils/auth.js');
  const googleUser = await User.create({
    name: 'Google User',
    email: verified.email,
    googleId: verified.sub,
    authProviders: ['google'],
  });
  const passwordUser = await User.create({
    name: 'Password User',
    email: 'password@example.com',
    passwordHash: EXISTING_PASSWORD_HASH,
    authProviders: ['password'],
  });

  const googleSafe = toSafeUser(googleUser);
  assert.deepEqual(googleSafe.authProviders, ['google']);
  assert.equal(googleSafe.hasPassword, false);
  // Neither the hash nor the external identity may leave the server.
  assert.equal(googleSafe.passwordHash, undefined);
  assert.equal(googleSafe.googleId, undefined);

  const passwordSafe = toSafeUser(passwordUser);
  assert.deepEqual(passwordSafe.authProviders, ['password']);
  assert.equal(passwordSafe.hasPassword, true);
  assert.equal(passwordSafe.passwordHash, undefined);
});
