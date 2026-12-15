import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import app from '../src/app.js';
import { registerLimiter } from '../src/routes/auth.routes.js';

process.env.NODE_ENV = 'test';

test('limits registration attempts by client IP', async () => {
  await registerLimiter.resetKey('127.0.0.1');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await request(app)
      .post('/api/auth/register')
      .send({})
      .expect(400);
  }

  const limited = await request(app)
    .post('/api/auth/register')
    .send({})
    .expect(429);

  assert.deepEqual(limited.body, {
    success: false,
    message: 'Too many registration attempts. Please try again later.',
  });
});
