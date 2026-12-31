import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { describeMongo, startMongo, stopMongo } from './helpers/mongoTestServer.js';
import app from '../src/app.js';
import User from '../src/models/User.js';
import { loginLimiter, loginRateLimit } from '../src/routes/auth.routes.js';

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

/**
 * Google's `name` claim is not guaranteed to satisfy the schema.
 *
 * `name` is `required` with `minlength: 2` and `maxlength: 80`. A one-character
 * Google name — or a one-character email local part, which is the fallback — used
 * to make `User.create` throw a validation error, so a real user got a 500 instead
 * of a session. The name is display text; it must never be the reason a valid
 * identity cannot sign in.
 */
test('a Google identity with an unusable name still creates an account', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');

  for (const claims of [
    { ...verified, sub: 'g-short', email: 'a@example.com', name: 'A' },
    { ...verified, sub: 'g-empty', email: 'b@example.com', name: '' },
    { ...verified, sub: 'g-missing', email: 'c@example.com', name: undefined },
    { ...verified, sub: 'g-long', email: 'd@example.com', name: 'X'.repeat(200) },
  ]) {
    const { user, created } = await findOrCreateUserFromGoogle(claims);
    assert.equal(created, true, `an account should be created for ${claims.email}`);
    // Whatever was stored must itself satisfy the schema, or the next save fails.
    //
    // `validateSync` reports "valid" as a falsy value, and which falsy value it is
    // has changed between Mongoose versions (`undefined` here, `null` elsewhere).
    // Asserting on the value rather than on its truthiness made this test fail
    // against a document that was perfectly valid — so test the property.
    const err = user.validateSync();
    assert.ok(!err, `${claims.email} stored an invalid name: ${err && Object.keys(err.errors)}`);
    assert.ok(user.name.length >= 2 && user.name.length <= 80, `name length ${user.name.length} for ${claims.email}`);
  }

  assert.equal(await User.countDocuments({}), 4);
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

/**
 * Origin protection on the new endpoint.
 *
 * `/api/auth/google` is mounted behind the same `requireAllowedOrigin` middleware
 * as every other auth route, but the existing cross-origin test only exercises
 * `/register`. A new endpoint that silently missed the middleware would look
 * perfectly healthy in that suite, so this asserts the property directly.
 *
 * This is also what stands between the flow and login CSRF: a cross-site page
 * cannot post the victim's browser to this endpoint from another origin.
 */
test('the /google route rejects a request from a disallowed origin', async () => {
  const response = await request(app)
    .post('/api/auth/google')
    .set('Origin', 'https://untrusted.example')
    .send({ idToken: 'any-token' });

  assert.equal(response.status, 403);
  assert.equal(response.body.success, false);
  // Rejected at the origin check, before any token reaches Google.
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(await User.countDocuments({}), 0);
});

test('the /google route spends the login rate-limit budget', async () => {
  // A missing token is the cheapest thing to send, and it must not be free:
  // without this the endpoint could be hammered without limit.
  //
  // The ceiling is read from the module rather than hardcoded, so the test states
  // the property ("the configured budget is spent, then the next request is
  // refused") instead of pinning a number that the environment may legitimately
  // raise for another job.
  for (let attempt = 0; attempt < loginRateLimit; attempt += 1) {
    const response = await request(app).post('/api/auth/google').send({});
    assert.equal(response.status, 400, `attempt ${attempt + 1} should reach validation`);
  }

  const limited = await request(app).post('/api/auth/google').send({});
  assert.equal(limited.status, 429);
  // A refused request must not have created anything.
  assert.equal(await User.countDocuments({}), 0);
});

/**
 * The profile payload, exercised through the real endpoint rather than by calling
 * `toSafeUser` on an in-memory document.
 *
 * The distinction matters and is the reason this test looks the way it does. A
 * freshly created document still holds `passwordHash` in memory, so calling the
 * helper directly cannot tell you what an API response will contain — and it did
 * not catch a real defect: `passwordHash` is `select: false` on the schema, so
 * `/api/users/me` returned `hasPassword: false` for every account, including
 * password accounts. Only a request against the running app sees the projection
 * that a query actually applies.
 */
test('the profile endpoint reports a password account as having a password', async () => {
  // An agent, so the session cookie the register response set is sent back
  // exactly as a browser would send it.
  const agent = request.agent(app);
  const registered = await agent
    .post('/api/auth/register')
    .send({ name: 'Password User', email: 'password@example.com', password: 'Vozinsight#2026' });
  assert.equal(registered.status, 201);

  const profile = await agent.get('/api/users/me');

  assert.equal(profile.status, 200);
  assert.deepEqual(profile.body.user.authProviders, ['password']);
  // The whole point: a password account must be reported as having a password,
  // or the client hides the password form from the users who need it.
  assert.equal(profile.body.user.hasPassword, true);
  // Neither the hash nor the external identity may leave the server.
  assert.equal(profile.body.user.passwordHash, undefined);
  assert.equal(profile.body.user.googleId, undefined);
});

test('the profile endpoint reports a Google account as having no password', async () => {
  const { findOrCreateUserFromGoogle } = await import('../src/services/auth.service.js');
  const { createAuthToken } = await import('../src/utils/auth.js');
  const { user } = await findOrCreateUserFromGoogle(verified);
  const cookie = `vozinsight_token=${createAuthToken(user._id)}; Path=/api`;

  const profile = await request(app).get('/api/users/me').set('Cookie', cookie);

  assert.equal(profile.status, 200);
  assert.deepEqual(profile.body.user.authProviders, ['google']);
  assert.equal(profile.body.user.hasPassword, false);
  assert.equal(profile.body.user.passwordHash, undefined);
  assert.equal(profile.body.user.googleId, undefined);
});
