import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { uploadLimiter } from '../src/routes/dataset.routes.js';
import { AUTH_COOKIE_NAME, createAuthToken } from '../src/utils/auth.js';

process.env.NODE_ENV = 'test';

test('limits authenticated CSV upload attempts before file processing', async () => {
  await uploadLimiter.resetKey('127.0.0.1');
  const cookie = `${AUTH_COOKIE_NAME}=${createAuthToken(new mongoose.Types.ObjectId())}`;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    await request(app)
      .post('/api/datasets')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', cookie)
      .expect(400);
  }

  const limited = await request(app)
    .post('/api/datasets')
    .set('Origin', 'http://localhost:5173')
    .set('Cookie', cookie)
    .expect(429);

  assert.deepEqual(limited.body, {
    success: false,
    message: 'Too many dataset uploads. Please try again later.',
  });
});
