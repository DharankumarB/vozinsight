import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import request from 'supertest';
import app from '../src/app.js';

test('loads ExcelJS with its CommonJS UUID dependency without breaking auth routes', async () => {
  const workbook = new ExcelJS.Workbook();
  assert.equal(typeof workbook.addWorksheet, 'function');

  process.env.NODE_ENV = 'test';
  const response = await request(app).get('/api/auth/me').expect(401);
  assert.equal(response.body.message, 'Authentication required.');
});
