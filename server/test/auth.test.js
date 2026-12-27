import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { describeMongo, startMongo, stopMongo } from './helpers/mongoTestServer.js';
import app from '../src/app.js';
import User from '../src/models/User.js';
import { registerLimiter } from '../src/routes/auth.routes.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-123456';

let mongo;

before(async () => {
  mongo = await startMongo();
  await mongoose.connect(mongo.uri);
  console.log(`auth.test.js using ${describeMongo(mongo)}`);
});

beforeEach(async () => {
  await registerLimiter.resetKey('127.0.0.1');
  await User.deleteMany({});
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await stopMongo(mongo);
});

const credentials = {
  name: 'Jordan Lee',
  email: 'Jordan.Lee@example.com',
  password: 'StrongPass9',
};

test('registers a user, normalizes email, and returns a secure HttpOnly cookie without passwordHash', async () => {
  const response = await request.agent(app)
    .post('/api/auth/register')
    .send(credentials)
    .expect(201);

  assert.equal(response.body.success, true);
  assert.equal(response.body.user.name, credentials.name);
  assert.equal(response.body.user.email, 'jordan.lee@example.com');
  assert.equal(Object.hasOwn(response.body.user, 'passwordHash'), false);
  const cookies = response.headers['set-cookie'];
  assert.ok(cookies.some((cookie) => /Path=\/api;/.test(cookie) && /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie)));
  assert.ok(cookies.some((cookie) => /Path=\/api\/auth;/.test(cookie) && /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(cookie)));
  assert.equal(await User.countDocuments(), 1);
  const user = await User.findOne({ email: 'jordan.lee@example.com' }).select('+passwordHash');
  assert.notEqual(user.passwordHash, credentials.password);
});

test('rejects duplicate email registration', async () => {
  await request(app).post('/api/auth/register').send(credentials).expect(201);
  const response = await request(app)
    .post('/api/auth/register')
    .send({ ...credentials, email: credentials.email.toLowerCase() })
    .expect(409);

  assert.deepEqual(response.body, {
    success: false,
    message: 'An account with this email already exists.',
  });
});

test('rejects invalid email and weak password with field details', async () => {
  const invalidEmail = await request(app)
    .post('/api/auth/register')
    .send({ ...credentials, email: 'not-an-email' })
    .expect(400);
  assert.equal(invalidEmail.body.success, false);
  assert.ok(invalidEmail.body.details.email);

  const weakPassword = await request(app)
    .post('/api/auth/register')
    .send({ ...credentials, password: 'weakpass' })
    .expect(400);
  assert.ok(weakPassword.body.details.password);
});

test('returns clear configuration errors when registration or login has no JWT secret', async () => {
  const originalSecret = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;

  try {
    const registrationResponse = await request(app)
      .post('/api/auth/register')
      .send(credentials)
      .expect(503);
    const loginResponse = await request(app)
      .post('/api/auth/login')
      .send({ email: credentials.email, password: credentials.password })
      .expect(503);

    const expectedBody = {
      success: false,
      message: 'Authentication is not configured. Set JWT_SECRET to a random secret of at least 32 characters in the project-root .env file or server environment.',
    };
    assert.deepEqual(registrationResponse.body, expectedBody);
    assert.deepEqual(loginResponse.body, expectedBody);
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('logs in with valid credentials and rejects an incorrect password generically', async () => {
  await request(app).post('/api/auth/register').send(credentials).expect(201);
  const loginResponse = await request.agent(app)
    .post('/api/auth/login')
    .send({ email: credentials.email, password: credentials.password })
    .expect(200);
  assert.equal(loginResponse.body.success, true);
  assert.equal(loginResponse.body.user.email, credentials.email.toLowerCase());
  assert.match(loginResponse.headers['set-cookie'][0], /HttpOnly/i);

  const wrongPassword = await request(app)
    .post('/api/auth/login')
    .send({ email: credentials.email, password: 'WrongPass9' })
    .expect(401);
  assert.equal(wrongPassword.body.message, 'Invalid email or password.');
});

test('requires authentication for /me and returns the safe profile for a valid cookie', async () => {
  await request(app).get('/api/auth/me')
    .expect(401)
    .expect(({ body }) => assert.deepEqual(body, {
      success: false,
      message: 'Authentication required.',
    }));

  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  const profile = await agent.get('/api/auth/me').expect(200);
  assert.equal(profile.body.success, true);
  assert.equal(profile.body.user.email, credentials.email.toLowerCase());
  assert.equal(Object.hasOwn(profile.body.user, 'passwordHash'), false);
  assert.ok(profile.headers['set-cookie'].some((cookie) => /Path=\/api;/.test(cookie)));
  await agent.get('/api/datasets').expect(200);
});

test('logout clears the cookie and the former session can no longer access /me', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  const logoutResponse = await agent.post('/api/auth/logout').expect(200);

  assert.equal(logoutResponse.body.success, true);
  assert.ok(logoutResponse.headers['set-cookie'].some((cookie) => /Path=\/api;/.test(cookie) && /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(cookie)));
  assert.ok(logoutResponse.headers['set-cookie'].some((cookie) => /Path=\/api\/auth;/.test(cookie) && /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(cookie)));
  await agent.get('/api/auth/me').expect(401);
  await agent.get('/api/datasets').expect(401);
});

test('rejects cross-origin authentication requests', async () => {
  const response = await request(app)
    .post('/api/auth/register')
    .set('Origin', 'https://untrusted.example')
    .send(credentials)
    .expect(403);
  assert.equal(response.body.success, false);
});
