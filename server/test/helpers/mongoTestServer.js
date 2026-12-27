import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * One reliable MongoDB lifecycle for the suites that need a real server.
 *
 * Why this exists
 * ---------------
 * Each suite used to call `MongoMemoryServer.create()` in its own `before()`
 * hook. When several suites run in the same invocation that means several mongod
 * processes starting at once, each allocating a port and (on a cold cache)
 * downloading the same binary. That is the most likely source of the
 * intermittent failure seen in CI, where the same four suites passed on one run
 * and failed on the next with no code change.
 *
 * This helper fixes that in two ways:
 *
 *  1. When `MONGODB_TEST_URI` is set (CI provides a pinned `mongo:7.0` service
 *     container), every suite shares that one server instead of starting its own.
 *  2. Each test *process* gets its own database name, so sharing a server cannot
 *     make suites collide.
 *
 * Readiness is verified explicitly with a `ping` command and a bounded retry, so
 * a suite never starts against a server that is still starting. Connection
 * failures are reported with a descriptive message rather than a raw driver
 * timeout.
 */

const READY_TIMEOUT_MS = Number(process.env.MONGODB_READY_TIMEOUT_MS) || 30000;
const PING_INTERVAL_MS = 500;
const SERVER_SELECTION_TIMEOUT_MS = 3000;

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** Removes credentials from a URI before it is written to a log. */
export function redactUri(uri = '') {
  return String(uri).replace(/\/\/([^@/]+)@/, '//***@');
}

/**
 * Points a base URI at a specific database, preserving host, port, options and
 * credentials.
 */
export function withDatabase(uri, database) {
  try {
    const url = new URL(uri);
    url.pathname = `/${database}`;
    return url.toString();
  } catch {
    // Not URL-parseable (some legacy connection strings); fall back to a
    // conservative suffix replacement.
    const [base, query] = String(uri).split('?');
    const withoutTrailingSlash = base.endsWith('/') ? base.slice(0, -1) : base;
    const withoutDatabase = withoutTrailingSlash.replace(/\/[^/]+$/, '');
    return query ? `${withoutDatabase}/${database}?${query}` : `${withoutDatabase}/${database}`;
  }
}

/**
 * Confirms the server actually answers before any test touches it.
 *
 * @returns {Promise<{version: string, database: string}>}
 */
export async function assertMongoReady(uri, {
  timeoutMs = READY_TIMEOUT_MS,
  intervalMs = PING_INTERVAL_MS,
} = {}) {
  const connection = await mongoose
    .createConnection(uri, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS })
    .asPromise();

  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  try {
    while (Date.now() < deadline) {
      try {
        await connection.db.admin().command({ ping: 1 });
        const info = await connection.db.admin().serverInfo();
        return { version: info.version, database: connection.name };
      } catch (error) {
        lastError = error;
        await sleep(intervalMs);
      }
    }
  } finally {
    await connection.close().catch(() => {});
  }

  throw new Error(
    `MongoDB at ${redactUri(uri)} did not become ready within ${timeoutMs}ms: ${lastError?.message ?? 'unknown error'}`,
  );
}

/**
 * @returns {Promise<{uri: string, ephemeral: boolean, info: object, stop: () => Promise<void>}>}
 */
export async function startMongo() {
  const baseUri = process.env.MONGODB_TEST_URI?.trim();

  if (baseUri) {
    // One shared server, one private database per test process.
    const uri = withDatabase(baseUri, `vozinsight_test_p${process.pid}`);
    const info = await assertMongoReady(uri);
    return {
      uri,
      ephemeral: false,
      info,
      async stop() {
        // Drop only this process's database. The shared server stays up for the
        // other suites, and nothing accumulates between runs.
        const connection = await mongoose
          .createConnection(uri, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS })
          .asPromise();
        try {
          await connection.dropDatabase();
        } finally {
          await connection.close().catch(() => {});
        }
      },
    };
  }

  const server = await MongoMemoryServer.create();
  const uri = server.getUri();
  const info = await assertMongoReady(uri);
  return {
    uri,
    ephemeral: true,
    info,
    async stop() {
      await server.stop();
    },
  };
}

/**
 * Stops a handle returned by `startMongo()`.
 *
 * Suites import this next to `startMongo`, so the teardown contract lives in one
 * place: every handle exposes `stop()`, whether the server was ephemeral or
 * shared. Tolerates an already-closed handle so a failing suite cannot mask its
 * own error with a teardown error.
 *
 * @param {{stop: () => Promise<void>}} handle
 */
export async function stopMongo(handle) {
  if (!handle || typeof handle.stop !== 'function') return;
  await handle.stop().catch(() => {});
}

/** Convenience wrapper so suites can log the server they are running against. */
export function describeMongo(handle) {
  return `${handle.ephemeral ? 'mongodb-memory-server' : 'shared MongoDB'} ${handle.info.version} (db ${handle.info.database})`;
}
