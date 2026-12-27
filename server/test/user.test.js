import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { describeMongo, startMongo, stopMongo } from './helpers/mongoTestServer.js';
import app from '../src/app.js';
import User from '../src/models/User.js';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-123456';

let mongo;

before(async () => {
  mongo = await startMongo();
  await mongoose.connect(mongo.uri);
  console.log(`user.test.js using ${describeMongo(mongo)}`);
});

beforeEach(async () => {
  await User.deleteMany({});
  await mongoose.connection.db.dropCollection('profilePhotos.files').catch(() => {});
  await mongoose.connection.db.dropCollection('profilePhotos.chunks').catch(() => {});
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await stopMongo(mongo);
});

const credentials = { name: 'Riley Chen', email: 'riley@example.com', password: 'StrongPass9' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=', 'base64');

test('requires authentication to read and update the current profile', async () => {
  await request(app).get('/api/users/me').expect(401);
  await request(app).patch('/api/users/me').field('name', 'Changed Name').expect(401);
});

test('returns the current user and safely persists permitted profile fields', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  const original = await agent.get('/api/users/me').expect(200);
  assert.equal(original.body.user.name, credentials.name);
  assert.equal(original.body.user.profilePhotoUrl, null);
  assert.equal(Object.hasOwn(original.body.user, 'passwordHash'), false);

  const updated = await agent.patch('/api/users/me')
    .field('name', '  Riley Chen Updated  ')
    .expect(200);
  assert.equal(updated.body.user.name, 'Riley Chen Updated');
  assert.equal(updated.body.user.email, credentials.email);
  assert.equal(Object.hasOwn(updated.body.user, 'passwordHash'), false);
  assert.equal((await User.findOne({ email: credentials.email })).name, 'Riley Chen Updated');
});

test('rejects attempts to modify email, role, or another user by supplying extra fields', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  await agent.patch('/api/users/me')
    .send({ name: 'Riley Chen', email: 'changed@example.com', role: 'admin', userId: '507f1f77bcf86cd799439011' })
    .expect(400);
  const user = await User.findOne({ email: credentials.email });
  assert.equal(user.name, credentials.name);
  assert.equal(user.email, credentials.email);
});

test('uploads profile photos to GridFS, serves them to their owner, and can remove them', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  const saved = await agent.patch('/api/users/me')
    .field('name', credentials.name)
    .attach('photo', png, { filename: 'avatar.png', contentType: 'image/png' })
    .expect(200);
  assert.match(saved.body.user.profilePhotoUrl, /^\/api\/users\/me\/photo\?/);
  const image = await agent.get('/api/users/me/photo').expect(200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.deepEqual(image.body, png);

  await agent.patch('/api/users/me').field('removePhoto', 'true').expect(200);
  await agent.get('/api/users/me/photo').expect(404);
});

test('rejects disguised image uploads and oversized profile photos', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/register').send(credentials).expect(201);
  await agent.patch('/api/users/me')
    .field('name', credentials.name)
    .attach('photo', Buffer.from('not an image'), { filename: 'avatar.png', contentType: 'image/png' })
    .expect(415);
  await agent.patch('/api/users/me')
    .field('name', credentials.name)
    .attach('photo', Buffer.alloc(2 * 1024 * 1024 + 1), { filename: 'avatar.png', contentType: 'image/png' })
    .expect(413);
});
