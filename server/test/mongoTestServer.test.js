import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redactUri, withDatabase } from './helpers/mongoTestServer.js';

test('withDatabase replaces the database without touching host, port or options', () => {
  assert.equal(
    withDatabase('mongodb://127.0.0.1:27017/vozinsight_ci', 'vozinsight_test_p4242'),
    'mongodb://127.0.0.1:27017/vozinsight_test_p4242',
  );
  assert.equal(
    withDatabase('mongodb://127.0.0.1:27017', 'vozinsight_test_p1'),
    'mongodb://127.0.0.1:27017/vozinsight_test_p1',
  );
  assert.equal(
    withDatabase('mongodb://127.0.0.1:27017/vozinsight_ci?replicaSet=rs0&retryWrites=true', 'db2'),
    'mongodb://127.0.0.1:27017/db2?replicaSet=rs0&retryWrites=true',
  );
  // Credentials survive the rewrite.
  assert.equal(
    withDatabase('mongodb://user:pass@db.example.com:27017/prod', 'test_db'),
    'mongodb://user:pass@db.example.com:27017/test_db',
  );
});

test('each test process gets a distinct database name', () => {
  const base = 'mongodb://127.0.0.1:27017/vozinsight_ci';
  const a = withDatabase(base, `vozinsight_test_p${process.pid}`);
  const b = withDatabase(base, `vozinsight_test_p${process.pid + 1}`);
  assert.notEqual(a, b, 'concurrent processes must not share a database');
  assert.match(a, /vozinsight_test_p\d+$/);
});

test('redactUri hides credentials before a URI is logged', () => {
  assert.equal(redactUri('mongodb://user:secret@host:27017/db'), 'mongodb://***@host:27017/db');
  assert.equal(redactUri('mongodb://host:27017/db'), 'mongodb://host:27017/db');
  assert.equal(redactUri(''), '');
});
